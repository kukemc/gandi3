const log = require('../util/log');
const Cast = require('../util/cast');
const BlockType = require('../extension-support/block-type');
const VariablePool = require('./variable-pool');
const jsexecute = require('./jsexecute');
const ExtensionCompile = require('./extension-compile');
const ExtensionExpression = require('./extension-expression');
const environment = require('./environment');

// Imported for JSDoc types, not to actually use
// eslint-disable-next-line no-unused-vars
const {IntermediateScript, IntermediateRepresentation} = require('./intermediate');

/**
 * @fileoverview Convert intermediate representations to JavaScript functions.
 */

/* eslint-disable max-len */
/* eslint-disable prefer-template */

const sanitize = string => {
    if (typeof string !== 'string') {
        log.warn(`sanitize got unexpected type: ${typeof string}`);
        string = '' + string;
    }
    return JSON.stringify(string).slice(1, -1);
};

const TYPE_NUMBER = 1;
const TYPE_STRING = 2;
const TYPE_BOOLEAN = 3;
const TYPE_UNKNOWN = 4;
const TYPE_NUMBER_NAN = 5;
const TYPE_PROCEDURE_RETURN = 6;

const primitiveArgument = arg => `(typeof ${arg} === "number" || typeof ${arg} === "string" || typeof ${arg} === "boolean")`;

const isConstantSource = source => /^(?:-?\d+(?:\.\d+)?(?:e[+-]?\d+)?|"(?:[^"\\]|\\.)*"|true|false|null)$/.test(source);

/**
 * The comparison helpers exactly as generated scripts see them, so constants can be compared at
 * compile time with runtime semantics.
 */
const runtimeCompare = {
    greater: jsexecute.scopedEval('(a, b) => compareGreaterThan(a, b)'),
    less: jsexecute.scopedEval('(a, b) => compareLessThan(a, b)'),
    equal: jsexecute.scopedEval('(a, b) => compareEqual(a, b)'),
    strictEqual: jsexecute.scopedEval('(a, b) => strictEquals(a, b)')
};

/**
 * 一段积木（IR 的 stack）里有没有「跳出循环」「跳过本次循环」，往里一直找到底。
 *
 * 循环只在里面真有这两块积木时才挂标签，别的循环编译出来和从前一个字不差。结果按
 * stack 数组记下来，同一段积木不重复找。
 * @type {WeakMap<Array, boolean>}
 */
const loopExitCache = new WeakMap();
const containsLoopExit = value => {
    if (Array.isArray(value)) {
        if (loopExitCache.has(value)) return loopExitCache.get(value);
        let found = false;
        for (let i = 0; i < value.length && !found; i++) {
            found = containsLoopExit(value[i]);
        }
        loopExitCache.set(value, found);
        return found;
    }
    if (!value || typeof value !== 'object') return false;
    if (value.kind === 'control.exitLoop') return true;
    for (const key in value) {
        const child = value[key];
        if (child && typeof child === 'object' && containsLoopExit(child)) return true;
    }
    return false;
};

/**
 * 三元积木两边能不能只算一边：两边都没有副作用才行。
 *
 * 解释器先求出所有 input 再调积木，两边都会算；编译器生成 `?:` 只算选中的那一边。
 * 只要有一边可能有副作用（带返回值的自制积木、扩展积木、插件积木），就得两边都算，
 * 和解释器一致。随机数不算副作用 —— 少取一次随机数看不出来。
 * @param {object} node IR 节点。
 * @returns {boolean} 没有副作用。
 */
const isPureNode = node => {
    if (Array.isArray(node)) return node.every(isPureNode);
    if (!node || typeof node !== 'object') return true;
    switch (node.kind) {
    case 'compat':
        if (!(node.compile && node.compile.pure)) return false;
        break;
    case 'procedures.call':
    case 'procedures.callAsync':
    case 'procedures.callWithReturn':
    case 'procedures.branch':
    case 'addons.call':
    // 读一个重新计算的参数等于在调用处把那块积木再算一遍，里面可能有带返回值的自制积木
    case 'args.lazy':
        return false;
    }
    for (const key in node) {
        const child = node[key];
        if (child && typeof child === 'object' && !isPureNode(child)) return false;
    }
    return true;
};

/**
 * @param {ConstantInput} input A constant.
 * @returns {number|string} The value a generated script would hold at runtime for `input.asUnknown()`.
 */
const constantRuntimeValue = input => {
    const value = input.constantValue;
    if (typeof value === 'number') return value;
    const numberValue = +value;
    if (numberValue.toString() === value) return numberValue;
    return `${value}`;
};

/**
 * @param {ConstantInput} input A constant.
 * @returns {number} The value a generated script would hold at runtime for `input.asNumber()`.
 */
const constantNumberValue = input => {
    const numberValue = +input.constantValue;
    return Number.isNaN(numberValue) ? 0 : numberValue;
};

/**
 * @param {Input} input An input.
 * @param {boolean} nonZero Whether zero should be rejected too.
 * @returns {boolean} true if the input is a constant that converts to a finite number.
 */
const isFiniteConstant = (input, nonZero) => {
    if (!(input instanceof ConstantInput)) return false;
    const value = constantNumberValue(input);
    if (!Number.isFinite(value)) return false;
    return !(nonZero && value === 0);
};

/**
 * Fold arithmetic on two constants. Only finite, non-zero results are folded: NaN, Infinity and -0
 * keep their runtime representation.
 * @param {Input} left Left operand.
 * @param {Input} right Right operand.
 * @param {function(number, number): number} fn The operation.
 * @returns {ConstantInput|null} Folded constant, or null.
 */
const foldArithmetic = (left, right, fn) => {
    if (!(left instanceof ConstantInput) || !(right instanceof ConstantInput)) return null;
    const result = fn(constantNumberValue(left), constantNumberValue(right));
    if (!Number.isFinite(result) || result === 0) return null;
    return new ConstantInput(result, true);
};

/**
 * Fold a comparison of two constants.
 * @param {Input} left Left operand.
 * @param {Input} right Right operand.
 * @param {function(*, *): boolean} fn One of runtimeCompare.
 * @returns {TypedInput|null} Folded boolean, or null.
 */
const foldCompare = (left, right, fn) => {
    if (!(left instanceof ConstantInput) || !(right instanceof ConstantInput)) return null;
    return new TypedInput(fn(constantRuntimeValue(left), constantRuntimeValue(right)) ? 'true' : 'false', TYPE_BOOLEAN);
};

// Pen-related constants
/**
 * 「重复执行」的身体抽成普通函数之后不能出现的东西。
 *
 * 脚本最外层是 `while (true) { 身体; yield; }`、身体里又不让出的时候，线程停在那个 yield 上，
 * 下一帧恢复生成器要做的就是「身体跑一遍、回到 yield」。于是生成器先把身体抽成箭头函数挂到
 * `thread.loopBody`，调度器以后每帧直接调它，不再恢复生成器（见 jsexecute 的 execute）。
 * 一万个克隆体各跑一个这样的循环时，恢复生成器本身比身体里那几块积木还贵。
 *
 * 抽出来以后身体里的 yield、return、break、continue、throw 都会落错地方（或者根本不合法），
 * 所以身体的源码里只要出现这几个词就照旧走生成器。字符串字面量里碰巧有这几个词也只是不优化。
 */
const DIRECT_LOOP_BLOCKERS = /\b(?:yield|return|break|continue|throw|retire)\b/;

const PEN_EXT = 'runtime.ext_pen';
const PEN_STATE = `${PEN_EXT}._getPenState(target)`;

/**
 * Variable pool used for factory function names.
 */
const factoryNameVariablePool = new VariablePool('factory');

/**
 * Variable pool used for generated functions (non-generator)
 */
const functionNameVariablePool = new VariablePool('fun');

/**
 * Variable pool used for generated generator functions.
 */
const generatorNameVariablePool = new VariablePool('gen');

/**
 * @typedef Input
 * @property {() => string} asNumber
 * @property {() => string} asNumberOrNaN
 * @property {() => string} asString
 * @property {() => string} asBoolean
 * @property {() => string} asColor
 * @property {() => string} asUnknown
 * @property {() => string} asSafe
 * @property {() => boolean} isAlwaysNumber
 * @property {() => boolean} isAlwaysNumberOrNaN
 * @property {() => boolean} isNeverNumber
 */

/**
 * @implements {Input}
 */
class TypedInput {
    constructor (source, type) {
        // for debugging
        if (typeof type !== 'number') throw new Error('type is invalid');
        this.source = source;
        this.type = type;
        if (this.type === TYPE_PROCEDURE_RETURN) {
            if (this.source) {
                this.source = `(${this.source})`;
            } else {
                this.source = `''`;
            }
        }
    }

    asNumber () {
        if (this.type === TYPE_NUMBER) return this.source;
        if (this.type === TYPE_NUMBER_NAN) return `(${this.source} || 0)`;
        return `(+${this.source} || 0)`;
    }

    asNumberOrNaN () {
        if (this.type === TYPE_NUMBER || this.type === TYPE_NUMBER_NAN) return this.source;
        return `(+${this.source})`;
    }

    asString () {
        if (this.type === TYPE_STRING) return this.source;
        return `("" + ${this.source})`;
    }

    asBoolean () {
        if (this.type === TYPE_BOOLEAN) return this.source;
        return `toBoolean(${this.source})`;
    }

    asColor () {
        return this.asUnknown();
    }

    asUnknown () {
        return this.source;
    }

    asSafe () {
        return this.asUnknown();
    }

    asProcedureReturn () {
        return `(()=>{return ${this.source} })()`;
    }

    isAlwaysNumber () {
        return this.type === TYPE_NUMBER;
    }

    isAlwaysNumberOrNaN () {
        return this.type === TYPE_NUMBER || this.type === TYPE_NUMBER_NAN;
    }

    isNeverNumber () {
        return false;
    }
}

/**
 * @implements {Input}
 */
class LetterInput extends TypedInput {
    constructor (value, position) {
        super(`((${value.asString()})[(${position} | 0) - 1] || "")`, TYPE_STRING);
        this.valueSource = value.asUnknown();
        this.position = position;
    }

    asNumber () {
        return `letterAsNumber(${this.valueSource}, ${this.position})`;
    }
}

/**
 * @implements {Input}
 */
class ConstantInput {
    constructor (constantValue, safe) {
        this.constantValue = constantValue;
        this.safe = safe;
    }

    asNumber () {
        // Compute at compilation time
        const numberValue = +this.constantValue;
        if (numberValue) {
            // It's important that we use the number's stringified value and not the constant value
            // Using the constant value allows numbers such as "010" to be interpreted as 8 (or SyntaxError in strict mode) instead of 10.
            return numberValue.toString();
        }
        // numberValue is one of 0, -0, or NaN
        if (Object.is(numberValue, -0)) {
            return '-0';
        }
        return '0';
    }

    asNumberOrNaN () {
        return this.asNumber();
    }

    asString () {
        return `"${sanitize('' + this.constantValue)}"`;
    }

    asBoolean () {
        // Compute at compilation time
        return Cast.toBoolean(this.constantValue).toString();
    }

    asColor () {
        // Attempt to parse hex code at compilation time
        if (/^#[0-9a-f]{6,8}$/i.test(this.constantValue)) {
            const hex = this.constantValue.substr(1);
            return Number.parseInt(hex, 16).toString();
        }
        return this.asUnknown();
    }

    asUnknown () {
        // Attempt to convert strings to numbers if it is unlikely to break things
        if (typeof this.constantValue === 'number') {
            // todo: handle NaN?
            return this.constantValue;
        }
        const numberValue = +this.constantValue;
        if (numberValue.toString() === this.constantValue) {
            return this.constantValue;
        }
        return this.asString();
    }

    asSafe () {
        if (this.safe) {
            return this.asUnknown();
        }
        return this.asString();
    }

    isAlwaysNumber () {
        const value = +this.constantValue;
        if (Number.isNaN(value)) {
            return false;
        }
        // Empty strings evaluate to 0 but should not be considered a number.
        if (value === 0) {
            return this.constantValue.toString().trim() !== '';
        }
        return true;
    }

    isAlwaysNumberOrNaN () {
        return this.isAlwaysNumber();
    }

    isNeverNumber () {
        return Number.isNaN(+this.constantValue);
    }
}

/**
 * @implements {Input}
 */
class VariableInput {
    /**
     * @param {string} source JS expression for the storage location.
     * @param {boolean} [numeric] Whether the variable lives in an unboxed number slot, so it can
     *   never hold anything but a number (possibly NaN).
     */
    constructor (source, numeric = false) {
        this.source = source;
        this.numeric = numeric;
        this.type = numeric ? TYPE_NUMBER_NAN : TYPE_UNKNOWN;
        /**
         * The value this variable was most recently set to, if any.
         * @type {Input}
         * @private
         */
        this._value = null;
    }

    /**
     * @param {Input} input The input this variable was most recently set to.
     */
    setInput (input) {
        if (input instanceof VariableInput) {
            // When being set to another variable, extract the value it was set to.
            // Otherwise, you may end up with infinite recursion in analysis methods when a variable is set to itself.
            if (input._value) {
                input = input._value;
            } else {
                this.type = this.numeric ? TYPE_NUMBER_NAN : TYPE_UNKNOWN;
                this._value = null;
                return;
            }
        }
        this._value = input;
        if (input instanceof TypedInput) {
            this.type = input.type;
        } else {
            this.type = TYPE_UNKNOWN;
        }
        // A slot stores the value as a number whatever the input was.
        if (this.numeric && this.type !== TYPE_NUMBER) {
            this.type = TYPE_NUMBER_NAN;
        }
    }

    asNumber () {
        if (this.type === TYPE_NUMBER) return this.source;
        if (this.type === TYPE_NUMBER_NAN) return `(${this.source} || 0)`;
        return `(+${this.source} || 0)`;
    }

    asNumberOrNaN () {
        if (this.type === TYPE_NUMBER || this.type === TYPE_NUMBER_NAN) return this.source;
        return `(+${this.source})`;
    }

    asString () {
        if (this.type === TYPE_STRING) return this.source;
        return `("" + ${this.source})`;
    }

    asBoolean () {
        if (this.type === TYPE_BOOLEAN) return this.source;
        return `toBoolean(${this.source})`;
    }

    asColor () {
        return this.asUnknown();
    }

    asUnknown () {
        return this.source;
    }

    asSafe () {
        return this.asUnknown();
    }

    isAlwaysNumber () {
        if (this.numeric && this.type === TYPE_NUMBER) {
            return true;
        }
        if (this._value) {
            return this._value.isAlwaysNumber();
        }
        return false;
    }

    isAlwaysNumberOrNaN () {
        // A slot holds a number or NaN whatever was assigned to it.
        if (this.numeric) {
            return true;
        }
        if (this._value) {
            return this._value.isAlwaysNumberOrNaN();
        }
        return false;
    }

    isNeverNumber () {
        if (this.numeric) {
            return false;
        }
        if (this._value) {
            return this._value.isNeverNumber();
        }
        return false;
    }
}

const getNamesOfCostumesAndSounds = runtime => {
    const result = new Set();
    for (const target of runtime.targets) {
        if (target.isOriginal) {
            const sprite = target.sprite;
            for (const costume of sprite.costumes) {
                result.add(costume.name);
            }
            for (const sound of sprite.sounds) {
                result.add(sound.name);
            }
        }
    }
    return result;
};

const isSafeConstantForEqualsOptimization = input => {
    const numberValue = +input.constantValue;
    // Do not optimize 0
    if (!numberValue) {
        return false;
    }
    // Do not optimize numbers when the original form does not match
    return numberValue.toString() === input.constantValue.toString();
};

/**
 * A frame contains some information about the current substack being compiled.
 */
class Frame {
    constructor (isLoop) {
        /**
         * Whether the current stack runs in a loop (while, for)
         * @type {boolean}
         * @readonly
         */
        this.isLoop = isLoop;

        /**
         * Whether the current block is the last block in the stack.
         * @type {boolean}
         */
        this.isLastBlock = false;
    }
}

class JSGenerator {
    /**
     * @param {IntermediateScript} script
     * @param {IntermediateRepresentation} ir
     * @param {Target} target
     */
    constructor (script, ir, target, boundParams = null) {
        this.script = script;
        this.ir = ir;
        this.target = target;
        this.source = '';

        /**
         * When compiling a specialised copy of a procedure: parameters bound to constants, by index.
         * @type {Array<ConstantInput>|null}
         */
        this.boundParams = boundParams;
        /**
         * Specialised procedure variants this script calls: key -> {variant, bound: [index, value][]}.
         * compile.js compiles and registers them.
         * @type {Map<string, {variant: string, bound: Array<[number, *]>}>}
         */
        this.specRequests = new Map();
        this.variableIds = new Set();
        this.calledProcedures = new Set();

        /**
         * @type {Object.<string, VariableInput>}
         */
        this.variableInputs = {};

        this.isWarp = script.isWarp;
        this.isProcedure = script.isProcedure;
        this.warpTimer = script.warpTimer;

        /**
         * Stack of frames, most recent is last item.
         * @type {Frame[]}
         */
        this.frames = [];

        /**
         * The current Frame.
         * @type {Frame}
         */
        this.currentFrame = null;

        this.namesOfCostumesAndSounds = getNamesOfCostumesAndSounds(target.runtime);

        this.localVariables = new VariablePool('a');
        this._setupVariablesPool = new VariablePool('b');
        this._setupVariables = {};

        this.descendedIntoModulo = false;
        this.isInHat = false;

        /**
         * Procedures currently being inlined into this script, innermost last.
         * Each entry: {variant, label, params: Input[]}.
         * @type {Array<{variant: string, label: string, params: Input[]}>}
         */
        this.inlineStack = [];

        /**
         * 「跳出循环」「跳过本次循环」该跳到哪。每进一个挂了标签的循环压一项
         * {loop, body}；进到函数边界（C 型积木的身体、内联进来的自制积木、扩展的循环
         * 模板）压一个 null —— JS 的 break 跨不出函数，解释器那边也在这些地方停。
         * @type {Array<?{loop: string, body: string}>}
         */
        this.loopExits = [];
        /**
         * How many more IR nodes may be inlined into this script.
         * @type {number}
         */
        this.inlineBudget = JSGenerator.INLINE_BUDGET;
        this.inlineLabels = new VariablePool('inl');

        /**
         * 正在生成第几层「身体」闭包（自制 C 型积木的积木堆参数）。
         *
         * 身体是写在调用处的，所以写在身体里的「返回」「停止这个脚本」说的是「从**写它
         * 的那个函数**返回」，而闭包里的 return 只退得出闭包。大于 0 时这两块积木改成
         * 抛一个哨兵，由外面那个函数接住 —— 见 stopScript / stopScriptAndReturn。
         * @type {number}
         */
        this.branchDepth = 0;
        /**
         * 这个函数里有没有身体会抛哨兵。有才给它套 try/catch。
         * @type {boolean}
         */
        this.catchesBranchUnwind = false;

        /**
         * Declarations hoisted to the top of the generated function (see hoistParameterExpression).
         * @type {string}
         */
        this.hoisted = '';
        /**
         * Memo of hoisted expressions: expression source -> local name.
         * @type {Map<string, string>}
         */
        this.hoistedExpressions = new Map();
        /**
         * Names of the two locals every compatibility-layer call site shares (see getCompatTemps).
         * @type {{inputs: string, result: string}|null}
         */
        this.compatTemps = null;
        // 同一 opcode 通常只有一种参数布局。只缓存键的顺序，参数值和求值顺序每次从当前积木取。
        this.compatLayouts = new Map();

        this.debug = this.target.runtime.debug;
    }

    /**
     * The locals that compatibility-layer call sites keep the inputs object and the block's return value in.
     * One pair per generated function is enough: a call site is finished with them before the next one starts,
     * and a nested reporter in the inputs completes before the enclosing object literal is assigned.
     * @returns {{inputs: string, result: string}} The local names.
     */
    getCompatTemps () {
        if (!this.compatTemps) {
            const inputs = this.localVariables.next();
            const result = this.localVariables.next();
            this.hoisted += `let ${inputs}, ${result};\n`;
            this.compatTemps = {inputs, result};
        }
        return this.compatTemps;
    }

    /**
     * Compute a pure expression of a procedure parameter once, at the top of the function, when the
     * same expression is used more than once (sin and cos of an angle parameter are the usual case).
     * Parameters are never reassigned in generated code, so the value cannot change.
     * @param {Input} operand The operand the expression is built from.
     * @param {string} source The full expression.
     * @returns {string} Either `source` unchanged or the name of the hoisted local.
     */
    hoistParameterExpression (operand, source) {
        if (this.inlineStack.length !== 0) return source;
        if (!(operand instanceof TypedInput) || !/^p\d+$/.test(operand.source)) return source;
        let name = this.hoistedExpressions.get(source);
        if (!name) {
            name = this.localVariables.next();
            this.hoistedExpressions.set(source, name);
            this.hoisted += `const ${name} = ${source};\n`;
        }
        return name;
    }

    /**
     * Number of IR nodes in a script (every object with a `kind`, including inputs). Cached on the script.
     * @param {IntermediateScript} script The script.
     * @returns {number} Node count.
     */
    static nodeCount (script) {
        if (typeof script._nodeCount === 'number') return script._nodeCount;
        let count = 0;
        const visit = value => {
            if (Array.isArray(value)) {
                for (const item of value) visit(item);
            } else if (value && typeof value === 'object') {
                if (typeof value.kind === 'string') count++;
                for (const key of Object.keys(value)) {
                    if (key === 'variable' || key === 'list') continue;
                    visit(value[key]);
                }
            }
        };
        visit(script.stack);
        script._nodeCount = count;
        return count;
    }

    /**
     * @param {number} index Parameter index.
     * @returns {Input|null} The input bound to that parameter while inlining, or null when not inlining.
     */
    inlinedParameter (index) {
        if (this.inlineStack.length === 0) {
            // A specialised procedure body: some of its own parameters are known constants.
            if (this.boundParams && this.boundParams[index]) return this.boundParams[index];
            return null;
        }
        const frame = this.inlineStack[this.inlineStack.length - 1];
        return frame.params[index] || new ConstantInput('', true);
    }

    /**
     * The JS expression that refers to the procedure a call node targets. When some arguments are
     * constants and the procedure is too big to inline, this asks for a copy of the procedure
     * specialised on those constants (compiled and registered by compile.js) and refers to that.
     * @param {*} node The call node.
     * @param {IntermediateScript} data The callee.
     * @param {Input[]} inputs The already-descended arguments.
     * @returns {string} JS reference to the function to call.
     */
    procedureReference (node, data, inputs) {
        const base = `thread.procedures["${sanitize(node.variant)}"]`;
        if (!JSGenerator.specialization || !data || data.stack === null) return this.genericReference(node.variant, base);
        // Recursion keeps its generic form.
        if (data.procedureCode === this.script.procedureCode) return this.genericReference(node.variant, base);
        if (data.dependedProcedures.includes(node.variant)) return this.genericReference(node.variant, base);
        const bound = [];
        for (let i = 0; i < inputs.length && i < data.arguments.length; i++) {
            const input = inputs[i];
            if (input instanceof ConstantInput && input.safe) {
                bound.push([i, input.constantValue]);
            }
        }
        if (bound.length === 0) return this.genericReference(node.variant, base);
        const key = `${node.variant}#${JSON.stringify(bound)}`;
        if (!data.specializationKeys) data.specializationKeys = new Set();
        if (!data.specializationKeys.has(key)) {
            if (data.specializationKeys.size >= JSGenerator.SPECIALIZE_MAX_VARIANTS) return this.genericReference(node.variant, base);
            data.specializationKeys.add(key);
        }
        this.calledProcedures.add(key);
        this.specRequests.set(key, {variant: node.variant, bound});
        return `thread.procedures["${sanitize(key)}"]`;
    }

    /**
     * Try to expand a stack call to a procedure in place instead of calling it.
     * Arguments that are constants are substituted directly, which lets the rest of the generator fold
     * arithmetic and comparisons on them; other arguments are evaluated once into local constants.
     * @param {*} node The 'procedures.call' node.
     * @returns {boolean} true if the call was inlined.
     */
    tryInlineProcedure (node) {
        if (!JSGenerator.inlining) return false;
        const data = this.ir.procedures[node.variant];
        if (!data || data.stack === null) return false;
        const inlineGlide = data.yields && data.inlineIntoGenerator && this.script.yields;
        if (data.yields && !inlineGlide) return false;
        // Anything that can yield or that recurses stays a real call.
        if (data.procedureCode === this.script.procedureCode) return false;
        if (this.inlineStack.length >= JSGenerator.INLINE_MAX_DEPTH) return false;
        for (const frame of this.inlineStack) {
            if (frame.variant === node.variant) return false;
        }
        const size = JSGenerator.nodeCount(data);
        if (size > JSGenerator.INLINE_MAX_SIZE || size > this.inlineBudget) return false;
        this.inlineBudget -= size;

        // Evaluate arguments in order, exactly like a call would.
        let setup = '';
        const params = [];
        for (const argument of node.arguments) {
            const input = this.descendInput(argument);
            if (input instanceof ConstantInput && input.safe) {
                params.push(input);
                continue;
            }
            const name = this.localVariables.next();
            setup += `const ${name} = ${input.asSafe()};\n`;
            let type = TYPE_UNKNOWN;
            if (input instanceof ConstantInput) {
                // An unsafe constant is passed as its string form, see ConstantInput.asSafe.
                type = TYPE_STRING;
            } else if (input.type !== TYPE_PROCEDURE_RETURN && typeof input.type === 'number') {
                type = input.type;
            }
            params.push(new TypedInput(name, type));
        }
        // The callee never saw more parameters than it declares; missing ones read as ''.
        while (params.length < data.arguments.length) params.push(new ConstantInput('', true));

        const label = this.inlineLabels.next();
        this.source += `${label}: {\n${setup}`;
        this.inlineStack.push({variant: node.variant, label, params});
        this.loopExits.push(null);
        const savedWarp = this.isWarp;
        const savedWarpTimer = this.warpTimer;
        // The body was analysed as non-yielding under its own warp setting; generate it that way.
        this.isWarp = data.isWarp;
        this.warpTimer = data.warpTimer;
        this.descendStack(data.stack, new Frame(false));
        this.isWarp = savedWarp;
        this.warpTimer = savedWarpTimer;
        this.inlineStack.pop();
        this.loopExits.pop();
        this.source += '}\n';
        return true;
    }

    /**
     * 开始生成一个循环。循环体里有「跳出 / 跳过」时给它两个标签：循环本身和包住循环体
     * 的块；没有就什么都不做，返回 null。
     * @param {Array} body 循环体的 IR。
     * @returns {?{loop: string, body: string}} 标签。
     */
    openLoop (body) {
        if (!containsLoopExit(body)) return null;
        const labels = {loop: this.localVariables.next(), body: this.localVariables.next()};
        this.loopExits.push(labels);
        return labels;
    }

    /**
     * 「重复执行」能不能让调度器直接调循环体（见 DIRECT_LOOP_BLOCKERS 上面的说明）。
     * 只认脚本最外层的、不加速的、条件恒为真的循环：加速时末尾是 `if (isStuck()) yield;`，
     * 自制积木的过程函数、C 型积木的身体闭包、内联展开的过程都不是线程的那个生成器。
     * @param {object} node control.while 节点。
     * @returns {boolean} 能不能。
     */
    canDirectLoop (node) {
        return !this.isWarp && !this.isProcedure && this.branchDepth === 0 && this.inlineStack.length === 0 &&
            node.condition.kind === 'constant' && node.condition.value === true;
    }

    /**
     * 生成循环体：挂了标签就用标签块包起来。
     *
     * 「跳过本次」是 `break` 出这个块，不是 `continue`：continue 会跳过循环末尾的
     * yieldLoop，非加速模式下循环一直不让出，整个编辑器就卡死了。
     * @param {?{loop: string, body: string}} labels openLoop 给的标签。
     * @param {Array} body 循环体的 IR。
     */
    descendLoopBody (labels, body) {
        if (labels) this.source += `${labels.body}: {\n`;
        this.descendStack(body, new Frame(true));
        if (labels) this.source += '}\n';
    }

    /**
     * 循环生成完了。
     * @param {?{loop: string, body: string}} labels openLoop 给的标签。
     */
    closeLoop (labels) {
        if (labels) this.loopExits.pop();
    }

    /**
     * Enter a new frame
     * @param {Frame} frame New frame.
     */
    pushFrame (frame) {
        this.frames.push(frame);
        this.currentFrame = frame;
    }

    /**
     * Exit the current frame
     */
    popFrame () {
        this.frames.pop();
        this.currentFrame = this.frames[this.frames.length - 1];
    }

    /**
     * @returns {boolean} true if the current block is the last command of a loop
     */
    isLastBlockInLoop () {
        for (let i = this.frames.length - 1; i >= 0; i--) {
            const frame = this.frames[i];
            if (!frame.isLastBlock) {
                return false;
            }
            if (frame.isLoop) {
                return true;
            }
        }
        return false;
    }

    /**
     * @param {object} node Input node to compile.
     * @returns {Input} Compiled input.
     */
    descendInput (node) {
        switch (node.kind) {
        case 'gandi.blockMutation':
            return new TypedInput(`${JSON.stringify(node.value)}`, TYPE_UNKNOWN);

        case 'procedures.branch':
            return new TypedInput(this.descendBranchClosure(node), TYPE_UNKNOWN);

        case 'args.bodyParam': {
            // 积木堆参数：就是包着它的那层身体闭包的第 index 个参数（见 descendBranchClosure）
            const locals = node.scope.locals;
            if (!locals) return new TypedInput('""', TYPE_STRING);
            return new TypedInput(locals[node.index], TYPE_UNKNOWN);
        }

        case 'args.ccw_hat_parameter': {
            // 从里往外：包着它的 C 型积木这一轮交的分支参数（branchInfo.params），都没给再看 hat 参数。
            // undefined / null 当作没给；都没有是空字符串 —— 解释器里 null 的返回值也是按空字符串用的
            const key = `"${sanitize(node.index)}"`;
            let source = `(thread.hatParam && thread.hatParam[${key}] != null ? thread.hatParam[${key}] : "")`;
            const scopes = node.scopes || [];
            for (let i = scopes.length - 1; i >= 0; i--) {
                const v = scopes[i].variable;
                if (!v) continue;
                source = `(${v}.params !== null && ${v}.params[${key}] != null ? ${v}.params[${key}] : ${source})`;
            }
            return new TypedInput(source, TYPE_UNKNOWN);
        }

        case 'addons.call':
            return new TypedInput(`(${this.descendAddonCall(node)})`, TYPE_UNKNOWN);

        case 'args.boolean': {
            const inlined = this.inlinedParameter(node.index);
            if (inlined) return new TypedInput(inlined.asBoolean(), TYPE_BOOLEAN);
            return new TypedInput(`toBoolean(p${node.index})`, TYPE_BOOLEAN);
        }

        case 'args.stringNumber': {
            const inlined = this.inlinedParameter(node.index);
            if (inlined) return inlined;
            return new TypedInput(`p${node.index}`, TYPE_UNKNOWN);
        }

        case 'args.lazy': {
            /*
             * 每次读取时重新计算的参数：调用处传来的是函数就调一次（procedures.lazyArgument），是值就是值
             * （字面量、空格子，特化时绑定的常量）。不会让出的那种编成箭头函数，没有 prototype；会让出的
             * 是生成器函数，要 yield* —— 靠 prototype 分开，免得每读一次都多造一个迭代器。
             */
            const inlined = this.inlinedParameter(node.index);
            if (inlined instanceof ConstantInput) {
                return node.boolean ? new TypedInput(inlined.asBoolean(), TYPE_BOOLEAN) : inlined;
            }
            const p = inlined ? inlined.asSafe() : `p${node.index}`;
            const source = `(typeof ${p} === "function" ? (${p}.prototype === undefined ? ${p}() : (yield* ${p}())) : ${p})`;
            // 那块积木可能改了变量（带返回值的自制积木），之后别再按之前推断的类型取变量
            this.resetVariableInputs();
            if (node.boolean) return new TypedInput(`toBoolean(${source})`, TYPE_BOOLEAN);
            return new TypedInput(source, TYPE_UNKNOWN);
        }

        case 'procedures.lazyArgument':
            return new TypedInput(this.descendLazyArgument(node), TYPE_UNKNOWN);

        case 'compat': {
            if (node.compile && node.compile.js) {
                return this.descendExtensionTemplate(node, false);
            }
            // Compatibility layer inputs never use flags.
            const call = this.fuseReporters(node) || this.generateCompatibilityLayerCall(node, false);
            // A declared return type is trusted after one cheap conversion, so a wrong declaration
            // cannot produce anything but a wrong value.
            switch (node.compile && node.compile.returns) {
            case 'number':
                return new TypedInput(`(+(${call}))`, TYPE_NUMBER_NAN);
            case 'string':
                return new TypedInput(`("" + (${call}))`, TYPE_STRING);
            case 'boolean':
                return new TypedInput(`(!!(${call}))`, TYPE_BOOLEAN);
            default:
                return new TypedInput(`(${call})`, TYPE_UNKNOWN);
            }
        }

        case 'constant':
            return this.safeConstantInput(node.value);

        case 'counter.get':
            return new TypedInput('runtime.ext_scratch3_control._counter', TYPE_NUMBER);

        case 'keyboard.pressed': {
            const key = this.descendInput(node.key);
            if (key instanceof ConstantInput) {
                // Resolve the key name once here instead of on every evaluation.
                const value = constantRuntimeValue(key);
                if (value !== 'any') {
                    const scratchKey = this.target.runtime.ioDevices.keyboard._keyArgToScratchKey(value);
                    return new TypedInput(`(runtime.ioDevices.keyboard._keysPressed.indexOf(${JSON.stringify(scratchKey)}) !== -1)`, TYPE_BOOLEAN);
                }
            }
            return new TypedInput(`runtime.ioDevices.keyboard.getKeyIsDown(${key.asSafe()})`, TYPE_BOOLEAN);
        }

        case 'list.contains':
            return new TypedInput(`listContains(${this.referenceVariable(node.list)}, ${this.descendInput(node.item).asUnknown()})`, TYPE_BOOLEAN);
        case 'list.contents':
            return new TypedInput(`listContents(${this.referenceVariable(node.list)})`, TYPE_STRING);
        case 'list.get': {
            const index = this.descendInput(node.index);
            if (environment.supportsNullishCoalescing) {
                if (index.isAlwaysNumberOrNaN()) {
                    return new TypedInput(`(${this.referenceVariable(node.list)}.value[(${index.asNumber()} | 0) - 1] ?? "")`, TYPE_UNKNOWN);
                }
                if (index instanceof ConstantInput && index.constantValue === 'last') {
                    return new TypedInput(`(${this.referenceVariable(node.list)}.value[${this.referenceVariable(node.list)}.value.length - 1] ?? "")`, TYPE_UNKNOWN);
                }
            }
            const list = this.referenceVariable(node.list);
            // 取列表值必须早于下标求值，嵌套积木可能在计算下标时替换整个列表。
            const read = this.frames.some(frame => frame.isLoop) ?
                this.evaluateOnce(jsexecute.listReader(list)) : 'listGet';
            return new TypedInput(`${read}(${list}.value, ${index.asUnknown()})`, TYPE_UNKNOWN);
        }
        case 'list.indexOf':
            return new TypedInput(`listIndexOf(${this.referenceVariable(node.list)}, ${this.descendInput(node.item).asUnknown()})`, TYPE_NUMBER);
        case 'list.count':
            return new TypedInput(`listCountOf(${this.referenceVariable(node.list)}, ${this.descendInput(node.item).asUnknown()})`, TYPE_NUMBER);
        case 'list.length':
            return new TypedInput(`${this.referenceVariable(node.list)}.value.length`, TYPE_NUMBER);

        case 'looks.size':
            return new TypedInput('Math.round(target.size)', TYPE_NUMBER);
        case 'looks.backdropName':
            return new TypedInput('(stage.getCostumes()[stage.currentCostume]?.name ?? "")', TYPE_STRING);
        case 'looks.backdropNumber':
            return new TypedInput('(stage.getCostumes().length && stage.currentCostume + 1)', TYPE_NUMBER);
        case 'looks.costumeName':
            return new TypedInput('(target.getCostumes()[target.currentCostume]?.name ?? "")', TYPE_STRING);
        case 'looks.costumeNumber':
            return new TypedInput('(target.getCostumes().length && target.currentCostume + 1)', TYPE_NUMBER);

        case 'motion.direction':
            return new TypedInput('target.direction', TYPE_NUMBER);
        case 'motion.rotationStyle':
            return new TypedInput('target.rotationStyle', TYPE_STRING);
        case 'motion.isRotationStyle':
            return new TypedInput(`(target.rotationStyle === "${sanitize(node.style)}")`, TYPE_BOOLEAN);
        case 'motion.rotationCenterOffset':
            return new TypedInput(`target.rotationCenterOffset[${node.axis}]`, TYPE_NUMBER);
        case 'motion.directionBetween':
        case 'motion.distanceBetween': {
            const fn = node.kind === 'motion.directionBetween' ? 'coreDirectionBetween' : 'coreDistanceBetween';
            const args = [node.x1, node.y1, node.x2, node.y2].map(input => this.descendInput(input).asNumber());
            // 坐标是 Infinity 时会得出 NaN
            return new TypedInput(`${fn}(${args.join(', ')})`, TYPE_NUMBER_NAN);
        }

        case 'looks.visible':
            return new TypedInput('target.visible', TYPE_BOOLEAN);
        case 'looks.layer':
            return new TypedInput('target.getSpriteLayer()', TYPE_NUMBER);
        case 'looks.effectValue':
            if (!Object.prototype.hasOwnProperty.call(this.target.effects, node.effect)) {
                return new ConstantInput(0, true);
            }
            return new TypedInput(`target.effects["${sanitize(node.effect)}"]`, TYPE_NUMBER);
        case 'looks.stretch':
            return new TypedInput(`target.stretch[${node.axis}]`, TYPE_NUMBER);
        case 'looks.costumeInfo': {
            const property = node.property;
            const type = property === 'name' ? TYPE_STRING : TYPE_NUMBER;
            if (node.costume.kind === 'constant' && node.costume.value === '_current_') {
                // 「当前造型」：编号和名字直接读，其它几项取当前造型对象交给一个小函数
                if (property === 'number') {
                    return new TypedInput('(target.getCostumes().length && target.currentCostume + 1)', TYPE_NUMBER);
                }
                if (property === 'name') {
                    return new TypedInput('(target.getCostumes()[target.currentCostume]?.name ?? "")', TYPE_STRING);
                }
                return new TypedInput(
                    `runtime.ext_scratch3_looks._costumeProperty(target.getCostumes()[target.currentCostume], ` +
                    `target.currentCostume, "${sanitize(property)}")`, TYPE_NUMBER);
            }
            // asSafe：菜单里的名字可能长得像数字（叫 "3" 的造型），不能被当成编号
            const costume = this.descendInput(node.costume).asSafe();
            return new TypedInput(
                `runtime.ext_scratch3_looks._costumeInfo(target, ${costume}, "${sanitize(property)}")`, type);
        }
        case 'looks.costumeCount':
            return new TypedInput(node.backdrop ? 'stage.getCostumes().length' : 'target.getCostumes().length',
                TYPE_NUMBER);

        case 'control.isClone':
            return new TypedInput('!target.isOriginal', TYPE_BOOLEAN);
        case 'control.targetId':
            return new TypedInput('target.id', TYPE_STRING);

        case 'pen.isDown':
            return new TypedInput(`${PEN_STATE}.penDown`, TYPE_BOOLEAN);
        case 'pen.param':
            // 和 scratch3_pen 的 _getPenParam 逐项对应
            switch (node.param) {
            case 'color':
            case 'saturation':
            case 'brightness':
                return new TypedInput(`${PEN_STATE}.${node.param}`, TYPE_NUMBER);
            case 'opacity':
                return new TypedInput(`(100 - ${PEN_STATE}.transparency)`, TYPE_NUMBER);
            case 'hex':
                return new TypedInput(`${PEN_EXT}._penHex(${PEN_STATE})`, TYPE_STRING);
            case 'size':
                // 直径别的扩展（画笔增强那一类）也会直接写，不保证不是 NaN
                return new TypedInput(`${PEN_STATE}.penAttributes.diameter`, TYPE_NUMBER_NAN);
            default:
                return new TypedInput(`${PEN_EXT}._getPenParam(target, "${sanitize(String(node.param))}")`, TYPE_UNKNOWN);
            }

        case 'sound.effectValue':
            if (node.effect !== 'pitch' && node.effect !== 'pan') {
                return new ConstantInput(0, true);
            }
            return new TypedInput(`runtime.ext_scratch3_sound._getSoundState(target).effects.${node.effect}`,
                TYPE_NUMBER);
        case 'sound.duration':
            return new TypedInput(
                `runtime.ext_scratch3_sound._getDuration(target, ${this.descendInput(node.sound).asSafe()})`,
                TYPE_NUMBER);
        case 'sound.isPlaying':
            return new TypedInput(
                `runtime.ext_scratch3_sound._isPlaying(target, ${this.descendInput(node.sound).asSafe()})`,
                TYPE_BOOLEAN);
        case 'sound.tagVolume':
            return new TypedInput(
                `runtime.ext_scratch3_sound._getTagVolume(${this.descendInput(node.tag).asSafe()})`,
                TYPE_NUMBER);
        case 'sound.volume':
            // getVolume 原样交出 target.volume，不转换（作品文件里写成字符串的也照旧是字符串）
            return new TypedInput('target.volume', TYPE_UNKNOWN);
        case 'motion.x':
            return new TypedInput('limitPrecision(target.x)', TYPE_NUMBER);
        case 'motion.y':
            return new TypedInput('limitPrecision(target.y)', TYPE_NUMBER);

        case 'interpolation.enabled':
            return new TypedInput('!!runtime.interpolationEnabled', TYPE_BOOLEAN);
        // 与 Scratch3InterpolationBlocks.projectFramerate 同一口径：0（跟随屏幕）按 60
        case 'interpolation.projectFramerate':
            return new TypedInput('(runtime.frameLoop.framerate > 0 ? runtime.frameLoop.framerate : 60)', TYPE_NUMBER);
        case 'mouse.down':
            return new TypedInput('runtime.ioDevices.mouse.getIsDown()', TYPE_BOOLEAN);
        case 'sensing.isTopmost':
            return new TypedInput('runtime.ext_scratch3_sensing.isTopmost(null, {target})', TYPE_BOOLEAN);
        case 'sensing.onStage':
            return new TypedInput('runtime.ext_scratch3_sensing.isOnStage(null, {target})', TYPE_BOOLEAN);
        case 'sensing.mouseClickedMe':
            return new TypedInput('runtime.ext_scratch3_sensing.mouseClickedMe(null, {target})', TYPE_BOOLEAN);
        case 'mouse.button': {
            const button = {left: 0, middle: 1, right: 2}[node.button];
            if (typeof button === 'number') {
                return new TypedInput(`runtime.ioDevices.mouse.getButtonIsDown(${button})`, TYPE_BOOLEAN);
            }
            return new TypedInput('runtime.ioDevices.mouse.getAnyButtonIsDown()', TYPE_BOOLEAN);
        }
        case 'mouse.x':
            return new TypedInput('runtime.ioDevices.mouse.getScratchX()', TYPE_NUMBER);
        case 'mouse.y':
            return new TypedInput('runtime.ioDevices.mouse.getScratchY()', TYPE_NUMBER);

        case 'noop':
            return new TypedInput('""', TYPE_STRING);

        case 'op.abs':
            return new TypedInput(`Math.abs(${this.descendInput(node.value).asNumber()})`, TYPE_NUMBER);
        case 'op.acos':
            // Needs to be marked as NaN because Math.acos(1.0001) === NaN
            return new TypedInput(`((Math.acos(${this.descendInput(node.value).asNumber()}) * 180) / Math.PI)`, TYPE_NUMBER_NAN);
        case 'op.add': {
            const left = this.descendInput(node.left);
            const right = this.descendInput(node.right);
            const folded = foldArithmetic(left, right, (a, b) => a + b);
            if (folded) return folded;
            // Needs to be marked as NaN because Infinity + -Infinity === NaN, unless one side is a
            // finite constant: finite + anything that is not NaN cannot be NaN.
            const type = isFiniteConstant(left, false) || isFiniteConstant(right, false) ? TYPE_NUMBER : TYPE_NUMBER_NAN;
            return new TypedInput(`(${left.asNumber()} + ${right.asNumber()})`, type);
        }
        case 'op.and':
            return new TypedInput(`(${this.descendInput(node.left).asBoolean()} && ${this.descendInput(node.right).asBoolean()})`, TYPE_BOOLEAN);
        case 'op.asin':
            // Needs to be marked as NaN because Math.asin(1.0001) === NaN
            return new TypedInput(`((Math.asin(${this.descendInput(node.value).asNumber()}) * 180) / Math.PI)`, TYPE_NUMBER_NAN);
        case 'op.atan':
            return new TypedInput(`((Math.atan(${this.descendInput(node.value).asNumber()}) * 180) / Math.PI)`, TYPE_NUMBER);
        case 'op.ceiling':
            return new TypedInput(`Math.ceil(${this.descendInput(node.value).asNumber()})`, TYPE_NUMBER);
        case 'op.contains':
            return new TypedInput(`(${this.descendInput(node.string).asString()}.toLowerCase().indexOf(${this.descendInput(node.contains).asString()}.toLowerCase()) !== -1)`, TYPE_BOOLEAN);
        case 'op.cos': {
            const value = this.descendInput(node.value);
            const folded = foldArithmetic(value, value, a => Math.round(Math.cos((Math.PI * a) / 180) * 1e10) / 1e10);
            if (folded) return folded;
            return new TypedInput(this.hoistParameterExpression(value, `(Math.round(Math.cos((Math.PI * ${value.asNumber()}) / 180) * 1e10) / 1e10)`), TYPE_NUMBER_NAN);
        }
        case 'op.divide': {
            const left = this.descendInput(node.left);
            const right = this.descendInput(node.right);
            const folded = foldArithmetic(left, right, (a, b) => a / b);
            if (folded) return folded;
            // Needs to be marked as NaN because 0 / 0 and Infinity / Infinity are NaN. A finite non-zero
            // constant on either side rules both out.
            const safe = isFiniteConstant(left, true) || isFiniteConstant(right, true);
            return new TypedInput(`(${left.asNumber()} / ${right.asNumber()})`, safe ? TYPE_NUMBER : TYPE_NUMBER_NAN);
        }
        case 'op.equals': {
            const left = this.descendInput(node.left);
            const right = this.descendInput(node.right);
            const folded = foldCompare(left, right, runtimeCompare.equal);
            if (folded) return folded;
            // When both operands are known to never be numbers, only use string comparison to avoid all number parsing.
            if (left.isNeverNumber() || right.isNeverNumber()) {
                // A constant operand is lower-cased once here instead of on every evaluation, and the
                // helper skips toLowerCase() on the other side when the strings already match exactly.
                if (right instanceof ConstantInput) {
                    const lower = JSON.stringify(`${right.constantValue}`.toLowerCase());
                    return new TypedInput(`strEqualsCI(${left.asString()}, ${lower})`, TYPE_BOOLEAN);
                }
                if (left instanceof ConstantInput) {
                    const lower = JSON.stringify(`${left.constantValue}`.toLowerCase());
                    return new TypedInput(`strEqualsCI(${right.asString()}, ${lower})`, TYPE_BOOLEAN);
                }
                return new TypedInput(`(${left.asString()}.toLowerCase() === ${right.asString()}.toLowerCase())`, TYPE_BOOLEAN);
            }
            const leftAlwaysNumber = left.isAlwaysNumber();
            const rightAlwaysNumber = right.isAlwaysNumber();
            // When both operands are known to be numbers, we can use ===
            if (leftAlwaysNumber && rightAlwaysNumber) {
                return new TypedInput(`(${left.asNumber()} === ${right.asNumber()})`, TYPE_BOOLEAN);
            }
            // One side may be NaN: NaN never equals a real number under Scratch's rules either
            // (it compares as the string "nan"), so === is still exact.
            if (leftAlwaysNumber && right.isAlwaysNumberOrNaN()) {
                return new TypedInput(`(${left.asNumber()} === ${right.asNumberOrNaN()})`, TYPE_BOOLEAN);
            }
            if (rightAlwaysNumber && left.isAlwaysNumberOrNaN()) {
                return new TypedInput(`(${left.asNumberOrNaN()} === ${right.asNumber()})`, TYPE_BOOLEAN);
            }
            // In certain conditions, we can use === when one of the operands is known to be a safe number.
            if (leftAlwaysNumber && left instanceof ConstantInput && isSafeConstantForEqualsOptimization(left)) {
                return new TypedInput(`(${left.asNumber()} === ${right.asNumber()})`, TYPE_BOOLEAN);
            }
            if (rightAlwaysNumber && right instanceof ConstantInput && isSafeConstantForEqualsOptimization(right)) {
                return new TypedInput(`(${left.asNumber()} === ${right.asNumber()})`, TYPE_BOOLEAN);
            }
            // No compile-time optimizations possible - use fallback method.
            return new TypedInput(`compareEqual(${left.asUnknown()}, ${right.asUnknown()})`, TYPE_BOOLEAN);
        }
        case 'op.e^':
            return new TypedInput(`Math.exp(${this.descendInput(node.value).asNumber()})`, TYPE_NUMBER);
        case 'op.floor':
            return new TypedInput(`Math.floor(${this.descendInput(node.value).asNumber()})`, TYPE_NUMBER);
        case 'op.greater': {
            const left = this.descendInput(node.left);
            const right = this.descendInput(node.right);
            const folded = foldCompare(left, right, runtimeCompare.greater);
            if (folded) return folded;
            // When the left operand is a number and the right operand is a number or NaN, we can use >
            if (left.isAlwaysNumber() && right.isAlwaysNumberOrNaN()) {
                return new TypedInput(`(${left.asNumber()} > ${right.asNumberOrNaN()})`, TYPE_BOOLEAN);
            }
            // When the left operand is a number or NaN and the right operand is a number, we can negate <=
            if (left.isAlwaysNumberOrNaN() && right.isAlwaysNumber()) {
                return new TypedInput(`!(${left.asNumberOrNaN()} <= ${right.asNumber()})`, TYPE_BOOLEAN);
            }
            // When either operand is known to never be a number, avoid all number parsing.
            if (left.isNeverNumber() || right.isNeverNumber()) {
                return new TypedInput(`(${left.asString()}.toLowerCase() > ${right.asString()}.toLowerCase())`, TYPE_BOOLEAN);
            }
            // No compile-time optimizations possible - use fallback method.
            return new TypedInput(`compareGreaterThan(${left.asUnknown()}, ${right.asUnknown()})`, TYPE_BOOLEAN);
        }
        case 'op.join':
            return new TypedInput(`(${this.descendInput(node.left).asString()} + ${this.descendInput(node.right).asString()})`, TYPE_STRING);
        case 'op.length':
            return new TypedInput(`${this.descendInput(node.string).asString()}.length`, TYPE_NUMBER);
        case 'op.less': {
            const left = this.descendInput(node.left);
            const right = this.descendInput(node.right);
            const folded = foldCompare(left, right, runtimeCompare.less);
            if (folded) return folded;
            // When the left operand is a number or NaN and the right operand is a number, we can use <
            if (left.isAlwaysNumberOrNaN() && right.isAlwaysNumber()) {
                return new TypedInput(`(${left.asNumberOrNaN()} < ${right.asNumber()})`, TYPE_BOOLEAN);
            }
            // When the left operand is a number and the right operand is a number or NaN, we can negate >=
            if (left.isAlwaysNumber() && right.isAlwaysNumberOrNaN()) {
                return new TypedInput(`!(${left.asNumber()} >= ${right.asNumberOrNaN()})`, TYPE_BOOLEAN);
            }
            // When either operand is known to never be a number, avoid all number parsing.
            if (left.isNeverNumber() || right.isNeverNumber()) {
                return new TypedInput(`(${left.asString()}.toLowerCase() < ${right.asString()}.toLowerCase())`, TYPE_BOOLEAN);
            }
            // No compile-time optimizations possible - use fallback method.
            return new TypedInput(`compareLessThan(${left.asUnknown()}, ${right.asUnknown()})`, TYPE_BOOLEAN);
        }
        case 'op.letterOf': {
            const value = this.descendInput(node.string);
            const position = this.descendInput(node.letter).asNumber();
            return new LetterInput(value, position);
        }
        case 'op.ln':
            // Needs to be marked as NaN because Math.log(-1) == NaN
            return new TypedInput(`Math.log(${this.descendInput(node.value).asNumber()})`, TYPE_NUMBER_NAN);
        case 'op.log':
            // Needs to be marked as NaN because Math.log(-1) == NaN
            return new TypedInput(`(Math.log(${this.descendInput(node.value).asNumber()}) / Math.LN10)`, TYPE_NUMBER_NAN);
        case 'op.mod':
            this.descendedIntoModulo = true;
            // Needs to be marked as NaN because mod(0, 0) (and others) == NaN
            return new TypedInput(`mod(${this.descendInput(node.left).asNumber()}, ${this.descendInput(node.right).asNumber()})`, TYPE_NUMBER_NAN);
        case 'op.multiply': {
            const left = this.descendInput(node.left);
            const right = this.descendInput(node.right);
            const folded = foldArithmetic(left, right, (a, b) => a * b);
            if (folded) return folded;
            // Needs to be marked as NaN because Infinity * 0 === NaN. A finite non-zero constant on
            // either side rules that out, and so does squaring (x * x can never pair 0 with Infinity).
            const safe = isFiniteConstant(left, true) || isFiniteConstant(right, true) ||
                (left === right && left instanceof VariableInput);
            return new TypedInput(`(${left.asNumber()} * ${right.asNumber()})`, safe ? TYPE_NUMBER : TYPE_NUMBER_NAN);
        }
        case 'op.not':
            return new TypedInput(`!${this.descendInput(node.operand).asBoolean()}`, TYPE_BOOLEAN);
        case 'op.or':
            return new TypedInput(`(${this.descendInput(node.left).asBoolean()} || ${this.descendInput(node.right).asBoolean()})`, TYPE_BOOLEAN);
        case 'op.random':
            if (node.useInts) {
                // Both inputs are ints, so we know neither are NaN
                return new TypedInput(`randomInt(${this.descendInput(node.low).asNumber()}, ${this.descendInput(node.high).asNumber()})`, TYPE_NUMBER);
            }
            if (node.useFloats) {
                return new TypedInput(`randomFloat(${this.descendInput(node.low).asNumber()}, ${this.descendInput(node.high).asNumber()})`, TYPE_NUMBER_NAN);
            }
            return new TypedInput(`runtime.ext_scratch3_operators._random(${this.descendInput(node.low).asUnknown()}, ${this.descendInput(node.high).asUnknown()})`, TYPE_NUMBER_NAN);
        case 'op.round':
            return new TypedInput(`Math.round(${this.descendInput(node.value).asNumber()})`, TYPE_NUMBER);
        case 'op.power': {
            const left = this.descendInput(node.left);
            const right = this.descendInput(node.right);
            const folded = foldArithmetic(left, right, Math.pow);
            if (folded) return folded;
            // (-8) ^ 0.5、0 ^ -1 之类会出 NaN / Infinity，所以标成可能是 NaN
            return new TypedInput(`Math.pow(${left.asNumber()}, ${right.asNumber()})`, TYPE_NUMBER_NAN);
        }
        case 'op.strictEquals': {
            const left = this.descendInput(node.left);
            const right = this.descendInput(node.right);
            const folded = foldCompare(left, right, runtimeCompare.strictEqual);
            if (folded) return folded;
            if (left.isAlwaysNumber() && right.isAlwaysNumber()) {
                return new TypedInput(`(${left.asNumber()} === ${right.asNumber()})`, TYPE_BOOLEAN);
            }
            // 有一边肯定不是数，就是逐字比 —— 和 Cast.strictEquals 的字符串分支一样
            if (left.isNeverNumber() || right.isNeverNumber()) {
                return new TypedInput(`(${left.asString()} === ${right.asString()})`, TYPE_BOOLEAN);
            }
            return new TypedInput(`strictEquals(${left.asUnknown()}, ${right.asUnknown()})`, TYPE_BOOLEAN);
        }
        case 'op.roundTo': {
            const value = this.descendInput(node.value);
            const digits = this.descendInput(node.digits);
            if (value instanceof ConstantInput && digits instanceof ConstantInput) {
                const folded = Cast.roundTo(constantNumberValue(value), constantNumberValue(digits));
                if (Number.isFinite(folded) && !Object.is(folded, -0)) return new ConstantInput(folded, true);
            }
            return new TypedInput(`roundTo(${value.asNumber()}, ${digits.asNumber()})`, TYPE_NUMBER);
        }
        case 'op.sign':
            return new TypedInput(`(Math.sign(${this.descendInput(node.value).asNumber()}) || 0)`, TYPE_NUMBER);
        case 'op.clamp':
            return new TypedInput(`coreClamp(${this.descendInput(node.value).asNumber()}, ${this.descendInput(node.min).asNumber()}, ${this.descendInput(node.max).asNumber()})`, TYPE_NUMBER);
        case 'op.mapRange': {
            const args = [node.value, node.fromLow, node.fromHigh, node.toLow, node.toHigh].map(input => this.descendInput(input).asNumber());
            return new TypedInput(`coreMapRange(${args.join(', ')})`, TYPE_NUMBER_NAN);
        }
        case 'op.logBase':
            return new TypedInput(`coreLogBase(${this.descendInput(node.value).asNumber()}, ${this.descendInput(node.base).asNumber()})`, TYPE_NUMBER_NAN);
        case 'op.nthRoot':
            return new TypedInput(`coreNthRoot(${this.descendInput(node.n).asNumber()}, ${this.descendInput(node.value).asNumber()})`, TYPE_NUMBER_NAN);
        case 'op.ternary': {
            const condition = this.descendInput(node.condition).asBoolean();
            const whenTrue = this.descendInput(node.whenTrue);
            const whenFalse = this.descendInput(node.whenFalse);
            const sameType = whenTrue instanceof TypedInput && whenFalse instanceof TypedInput &&
                whenTrue.type === whenFalse.type && whenTrue.type !== TYPE_PROCEDURE_RETURN;
            const type = sameType ? whenTrue.type : TYPE_UNKNOWN;
            if (isPureNode(node.whenTrue) && isPureNode(node.whenFalse)) {
                return new TypedInput(`(${condition} ? ${whenTrue.asSafe()} : ${whenFalse.asSafe()})`, type);
            }
            // 有副作用：像解释器一样先按顺序把两边都算出来，再二选一
            const a = this.localVariables.next();
            const b = this.localVariables.next();
            const c = this.localVariables.next();
            this.hoisted += `let ${a}, ${b}, ${c};\n`;
            return new TypedInput(
                `((${c} = ${condition}), (${a} = ${whenTrue.asSafe()}), (${b} = ${whenFalse.asSafe()}), ` +
                `(${c} ? ${a} : ${b}))`, type);
        }
        case 'op.sin': {
            const value = this.descendInput(node.value);
            const folded = foldArithmetic(value, value, a => Math.round(Math.sin((Math.PI * a) / 180) * 1e10) / 1e10);
            if (folded) return folded;
            return new TypedInput(this.hoistParameterExpression(value, `(Math.round(Math.sin((Math.PI * ${value.asNumber()}) / 180) * 1e10) / 1e10)`), TYPE_NUMBER_NAN);
        }
        case 'op.sqrt': {
            const value = this.descendInput(node.value);
            const folded = foldArithmetic(value, value, a => Math.sqrt(a));
            if (folded) return folded;
            // Needs to be marked as NaN because Math.sqrt(-1) === NaN
            return new TypedInput(`Math.sqrt(${value.asNumber()})`, TYPE_NUMBER_NAN);
        }
        case 'op.subtract': {
            const left = this.descendInput(node.left);
            const right = this.descendInput(node.right);
            const folded = foldArithmetic(left, right, (a, b) => a - b);
            if (folded) return folded;
            // Needs to be marked as NaN because Infinity - Infinity === NaN, unless one side is a
            // finite constant.
            const type = isFiniteConstant(left, false) || isFiniteConstant(right, false) ? TYPE_NUMBER : TYPE_NUMBER_NAN;
            return new TypedInput(`(${left.asNumber()} - ${right.asNumber()})`, type);
        }
        case 'op.tan':
            return new TypedInput(`tan(${this.descendInput(node.value).asNumber()})`, TYPE_NUMBER_NAN);
        case 'op.10^':
            return new TypedInput(`(10 ** ${this.descendInput(node.value).asNumber()})`, TYPE_NUMBER);

        //TODO - don't compatiable with tw procedures.call reporter
        // we use procedures.callWithReturn instead
        // should be compatible with tw procedures.call reporter in future
        case 'procedures.call': {
            const procedureCode = node.code;
            const procedureVariant = node.variant;
            const procedureData = this.ir.procedures[procedureVariant];
            if (procedureData.stack === null) {
                // TODO still need to evaluate arguments for side effects
                return new TypedInput('""', TYPE_STRING);
            }

            // Recursion makes this complicated because:
            //  - We need to yield *between* each call in the same command block
            //  - We need to evaluate arguments *before* that yield happens

            const args = [];
            const inputs = [];
            for (const input of node.arguments) {
                const descended = this.descendInput(input);
                inputs.push(descended);
                args.push(descended.asSafe());
            }
            const joinedArgs = args.join(',');
            const procedureReference = this.procedureReference(node, procedureData, inputs);

            const yieldForRecursion = !this.isWarp && procedureCode === this.script.procedureCode;
            const yieldForHat = this.isInHat;
            if (yieldForRecursion || yieldForHat) {
                const runtimeFunction = procedureData.yields ? 'yieldThenCallGenerator' : 'yieldThenCall';
                return new TypedInput(`(yield* ${runtimeFunction}(${procedureReference}, ${joinedArgs}))`, TYPE_UNKNOWN);
            }
            if (procedureData.yields) {
                return new TypedInput(`(yield* ${procedureReference}(${joinedArgs}))`, TYPE_UNKNOWN);
            }
            return new TypedInput(`${procedureReference}(${joinedArgs})`, TYPE_UNKNOWN);
        }

        case 'procedures.callAsync': {
            // 写在输入里的老式（TurboWarp）调用碰上异步定义：照样另起线程，值是空的
            const args = node.arguments.map(input => this.descendInput(input).asSafe()).join(', ');
            return new TypedInput(`(runtime.startAsyncProcedure(thread, "${sanitize(node.code)}", null, [${args}], "${sanitize(node.variant)}"), "")`, TYPE_STRING);
        }

        case 'procedures.callWithReturn': {
            const source = this.descendProcedure(node);
            // if (!source) break;
            return new TypedInput(source, TYPE_PROCEDURE_RETURN);
        }

        case 'sensing.answer':
            return new TypedInput(`runtime.ext_scratch3_sensing._answer`, TYPE_STRING);
        case 'sensing.colorTouchingColor':
            return new TypedInput(`target.colorIsTouchingColor(colorToList(${this.descendInput(node.target).asColor()}), colorToList(${this.descendInput(node.mask).asColor()}))`, TYPE_BOOLEAN);
        case 'sensing.date':
            return new TypedInput(`(new Date().getDate())`, TYPE_NUMBER);
        case 'sensing.dayofweek':
            return new TypedInput(`(new Date().getDay() + 1)`, TYPE_NUMBER);
        case 'sensing.daysSince2000':
            return new TypedInput('daysSince2000()', TYPE_NUMBER);
        case 'sensing.deltaTime':
            return new TypedInput('runtime.deltaTime', TYPE_NUMBER);
        case 'sensing.perSecond':
            return new TypedInput(`(${this.descendInput(node.value).asNumber()} * runtime.deltaTime)`, TYPE_NUMBER_NAN);
        case 'sensing.framerate':
            return new TypedInput('(Math.round(runtime.measuredFramerate * 10) / 10)', TYPE_NUMBER);
        case 'sensing.stageWidth':
            return new TypedInput('runtime.stageWidth', TYPE_NUMBER);
        case 'sensing.stageHeight':
            return new TypedInput('runtime.stageHeight', TYPE_NUMBER);
        case 'sensing.distance':
            // TODO: on stages, this can be computed at compile time
            return new TypedInput(`distance(${this.descendInput(node.target).asString()})`, TYPE_NUMBER);
        case 'sensing.hour':
            return new TypedInput(`(new Date().getHours())`, TYPE_NUMBER);
        case 'sensing.minute':
            return new TypedInput(`(new Date().getMinutes())`, TYPE_NUMBER);
        case 'sensing.month':
            return new TypedInput(`(new Date().getMonth() + 1)`, TYPE_NUMBER);
        case 'sensing.of': {
            const object = this.descendInput(node.object).asString();
            const property = node.property;
            if (node.object.kind === 'constant') {
                const isStage = node.object.value === '_stage_';
                // Note that if target isn't a stage, we can't assume it exists
                const objectReference = isStage ? 'stage' : this.evaluateOnce(`runtime.getSpriteTargetByName(${object})`);
                if (property === 'volume') {
                    return new TypedInput(`(${objectReference} ? ${objectReference}.volume : 0)`, TYPE_NUMBER);
                }
                if (isStage) {
                    switch (property) {
                    case 'background #':
                        // fallthrough for scratch 1.0 compatibility
                    case 'backdrop #':
                        return new TypedInput(`(${objectReference}.getCostumes().length && ${objectReference}.currentCostume + 1)`, TYPE_NUMBER);
                    case 'backdrop name':
                        return new TypedInput(`(${objectReference}.getCostumes()[${objectReference}.currentCostume]?.name ?? "")`, TYPE_STRING);
                    }
                } else {
                    switch (property) {
                    case 'x position':
                        return new TypedInput(`(${objectReference} ? ${objectReference}.x : 0)`, TYPE_NUMBER);
                    case 'y position':
                        return new TypedInput(`(${objectReference} ? ${objectReference}.y : 0)`, TYPE_NUMBER);
                    case 'direction':
                        return new TypedInput(`(${objectReference} ? ${objectReference}.direction : 0)`, TYPE_NUMBER);
                    case 'costume #':
                        return new TypedInput(`(${objectReference} ? (${objectReference}.getCostumes().length && ${objectReference}.currentCostume + 1) : 0)`, TYPE_NUMBER);
                    case 'costume name':
                        return new TypedInput(`(${objectReference} ? (${objectReference}.getCostumes()[${objectReference}.currentCostume]?.name ?? "") : 0)`, TYPE_UNKNOWN);
                    case 'size':
                        return new TypedInput(`(${objectReference} ? ${objectReference}.size : 0)`, TYPE_NUMBER);
                    case '_gandi_visible_':
                        return new TypedInput(`(${objectReference} ? ${objectReference}.visible : 0)`, TYPE_UNKNOWN);
                    case '_gandi_layer_':
                        return new TypedInput(`(${objectReference} ? ${objectReference}.getSpriteLayer() : 0)`,
                            TYPE_NUMBER);
                    case '_gandi_rotationstyle_':
                        return new TypedInput(`(${objectReference} ? ${objectReference}.rotationStyle : 0)`,
                            TYPE_UNKNOWN);
                    case '_gandi_stretchx_':
                        return new TypedInput(`(${objectReference} ? ${objectReference}.stretch[0] : 0)`, TYPE_NUMBER);
                    case '_gandi_stretchy_':
                        return new TypedInput(`(${objectReference} ? ${objectReference}.stretch[1] : 0)`, TYPE_NUMBER);
                    }
                }
                const variableReference = this.evaluateOnce(`${objectReference} && ${objectReference}.lookupVariableByNameAndType("${sanitize(property)}", "", true)`);
                return new TypedInput(`(${variableReference} ? ${variableReference}.value : 0)`, TYPE_UNKNOWN);
            }
            return new TypedInput(`runtime.ext_scratch3_sensing.getAttributeOf({OBJECT: ${object}, PROPERTY: "${sanitize(property)}" })`, TYPE_UNKNOWN);
        }
        case 'sensing.second':
            return new TypedInput(`(new Date().getSeconds())`, TYPE_NUMBER);
        case 'sensing.touching':
            return new TypedInput(`target.isTouchingObject(${this.descendInput(node.object).asUnknown()})`, TYPE_BOOLEAN);
        case 'sensing.touchingColor':
            return new TypedInput(`target.isTouchingColor(colorToList(${this.descendInput(node.color).asColor()}))`, TYPE_BOOLEAN);
        case 'sensing.username':
            return new TypedInput('runtime.ioDevices.userData.getUsername()', TYPE_STRING);
        case 'sensing.year':
            return new TypedInput(`(new Date().getFullYear())`, TYPE_NUMBER);

        case 'timer.get':
            return new TypedInput('runtime.ioDevices.clock.projectTimer()', TYPE_NUMBER);

        case 'tw.lastKeyPressed':
            return new TypedInput('runtime.ioDevices.keyboard.getLastKeyPressed()', TYPE_STRING);

        case 'var.get':
            return this.descendVariable(node.variable);

        case 'noop': {
            return new TypedInput('""', TYPE_STRING);
        }
        default:
            log.warn(`JS: Unknown input: ${node.kind}`, node);
            throw new Error(`JS: Unknown input: ${node.kind}`);
        }
    }

    /**
     * @param {*} node Stacked node to compile.
     */
    /**
     * 带参数的广播多给 startHats 的第三个实参；不带参数时什么都不写，产物和原版逐字相同。
     * @param {object} node 广播节点。
     * @returns {string} 要接在第二个实参后面的源码。
     */
    broadcastArgsSource (node) {
        if (!node.args.length) return '';
        return `, [${node.args.map(arg => this.descendInput(arg).asSafe()).join(', ')}]`;
    }

    descendStackedBlock (node) {
        switch (node.kind) {
        case 'addons.call':
            this.source += `${this.descendAddonCall(node)};\n`;
            break;

        case 'compat': {
            // If the last command in a loop returns a promise, immediately continue to the next iteration.
            // If you don't do this, the loop effectively yields twice per iteration and will run at half-speed.
            const isLastInLoop = this.isLastBlockInLoop();

            const blockType = node.blockType;
            if (node.compile && node.compile.js) {
                // The extension gave the compiler the block body itself; nothing is called.
                this.source += `${this.descendExtensionTemplate(node, true)};\n`;
                break;
            }
            if (node.compile && node.compile.sync) {
                // No promise can come back, so there is no resumed-from-promise flag to check either.
                this.source += `${this.generateCompatibilityLayerCall(node, false, null, true)};\n`;
                break;
            }
            if (blockType === BlockType.COMMAND || blockType === BlockType.HAT) {
                this.source += `${this.generateCompatibilityLayerCall(node, isLastInLoop, null, true)};\n`;
            } else if (blockType === BlockType.CONDITIONAL || blockType === BlockType.LOOP) {
                const branchVariable = this.localVariables.next();
                // 扩展的循环积木和原生循环一样能被「跳出 / 跳过」；条件型的不挂标签，
                // 里面的跳出直接穿过去找外层的循环（解释器也是这样）
                const labels = blockType === BlockType.LOOP ? this.openLoop(node.substacks) : null;
                this.source += `const ${branchVariable} = createBranchInfo(${blockType === BlockType.LOOP});\n`;
                // 身体里的参数椭圆读这个 branchInfo 的 params（见 irgen 的 branchParamScopes）
                if (node.paramScope) node.paramScope.variable = branchVariable;
                if (labels) this.source += `${labels.loop}: `;
                this.source += `while (${branchVariable}.branch = +(${this.generateCompatibilityLayerCall(node, false, branchVariable)})) {\n`;
                this.source += `switch (${branchVariable}.branch) {\n`;
                for (const index in node.substacks) {
                    this.source += `case ${+index}: {\n`;
                    if (labels) this.source += `${labels.body}: {\n`;
                    this.descendStack(node.substacks[index], new Frame(false));
                    if (labels) this.source += '}\n';
                    this.source += `break;\n`;
                    this.source += `}\n`; // close case
                }
                this.source += '}\n'; // close switch
                this.closeLoop(labels);
                this.source += `if (!${branchVariable}.isLoop) break;\n`;
                this.yieldLoop();
                this.source += '}\n'; // close while
            } else {
                throw new Error(`Unknown block type: ${blockType}`);
            }

            if (isLastInLoop) {
                this.source += 'if (hasResumedFromPromise) {hasResumedFromPromise = false;continue;}\n';
            }
            break;
        }

        case 'control.createClone':
            this.source += `runtime.ext_scratch3_control._createClone(${this.descendInput(node.target).asString()}, target);\n`;
            break;
        case 'control.deleteClone':
            this.source += 'if (!target.isOriginal) {\n';
            this.source += '  runtime.disposeTarget(target);\n';
            this.source += '  runtime.stopForTarget(target);\n';
            this.retire();
            this.source += '}\n';
            break;
        case 'control.for': {
            this.resetVariableInputs();
            const index = this.localVariables.next();
            const labels = this.openLoop(node.do);
            this.source += `var ${index} = 0; `;
            if (this.kernels && this.isWarp && !labels) {
                const kernel = require('./numeric-loop').counted(node, this.target.runtime.compilerOptions.numericBackend);
                if (kernel) {
                    const left = this.localVariables.next();
                    this.generateKernel(kernel, left, `var ${left} = ${Number(node.count.value)}`, index);
                } else if (node.count.kind === 'list.length') {
                    const map = require('./numeric-loop').listMap(node, this.target.runtime.compilerOptions.numericBackend, this.target.runtime.numericWorkers);
                    if (map) {
                        const fn = '$kernels[' + (this.kernels.push(map) - 1) + ']';
                        const list = this.referenceVariable(node.count.list);
                        const counter = this.referenceVariable(node.variable);
                        const end = this.localVariables.next();
                        this.source += `while (${counter}._slot && ${list}.value.length - ${index} >= 32) {\n`;
                        // Independent numeric maps can cross several 100-item timer windows. Check
                        // the warp clock immediately after every such bounded segment.
                        const chunk = this.warpTimer && !map.parallel ? 'stuckCounter' : 4096;
                        this.source += `var ${end} = Math.min(${index} + ${chunk}, ${list}.value.length);\n`;
                        this.source += `if (!${fn}(${list}.value, ${index}, ${end})) break;\n`;
                        this.source += `${list}._monitorUpToDate = false;\n`;
                        if (this.warpTimer && !map.parallel) this.source += `stuckCounter -= ${end} - ${index};\n`;
                        this.source += `${counter}.value = ${index} = ${end};\n`;
                        if (this.warpTimer) {
                            this.source += map.parallel ? 'if (checkWarpTime()) yield;\n' :
                                'if (stuckCounter === 0 && checkWarpTime()) yield;\n';
                        }
                        this.source += '}\n';
                    }
                }
            }
            if (labels) this.source += `${labels.loop}: `;
            this.source += `while (${index} < ${this.descendInput(node.count).asNumber()}) { `;
            this.source += `${index}++; `;
            this.source += `${this.referenceVariable(node.variable)}.value = ${index};\n`;
            this.descendLoopBody(labels, node.do);
            this.closeLoop(labels);
            this.yieldLoop();
            this.source += '}\n';
            break;
        }
        case 'control.if':
            this.source += `if (${this.descendInput(node.condition).asBoolean()}) {\n`;
            this.descendStack(node.whenTrue, new Frame(false));
            // only add the else branch if it won't be empty
            // this makes scripts have a bit less useless noise in them
            if (node.whenFalse.length) {
                this.source += `} else {\n`;
                this.descendStack(node.whenFalse, new Frame(false));
            }
            this.source += `}\n`;
            break;
        case 'control.switch': {
            /*
             * 匹配（#601）：VALUE 先落进一个局部变量，只求一次（随机数、计时器这类每次求值都不同），
             * 然后编成 if / else if 链。不用 JS 的 switch：那是 ===，而这里要和「=」一样的比较；
             * 而且身体里的「跳出循环」编出来是 `break 标签` 或者裸 `break`，裸 break 在 JS 的
             * switch 里只会跳出 switch。
             */
            const value = this.localVariables.next();
            const subject = this.descendInput(node.value).asUnknown();
            this.source += `var ${value} = ${subject};\n`;
            node.cases.forEach((item, index) => {
                const test = this.descendInput(item.value).asUnknown();
                this.source += `${index ? '} else ' : ''}if (compareEqual(${value}, ${test})) {\n`;
                this.descendStack(item.do, new Frame(false));
            });
            if (node.default.length) {
                this.source += '} else {\n';
                this.descendStack(node.default, new Frame(false));
            }
            this.source += '}\n';
            break;
        }
        case 'control.repeat': {
            const local = this.kernels && this.isWarp && this.frames.length === 1 && !this.inlineStack.length &&
                this.target.runtime.compilerOptions.numericBackend !== 'off' &&
                require('./warp-loop').compile(this, node);
            if (local) this.source += `if (!(${local})) {\n`;
            const i = this.localVariables.next();
            const labels = this.openLoop(node.do);
            const times = this.descendInput(node.times).asNumber();
            const profiles = this.target.runtime.compilerLoopProfiles;
            let init = `var ${i} = ${times}`;
            if (this.kernels && this.isWarp && !labels && this.target.runtime.compilerOptions.numericBackend !== 'off') {
                const item = node.do && node.do.length === 1 && node.do[0];
                if (item && item.kind === 'var.set' && !item.variable.isCloud && !item.variable.numeric &&
                    item.value.kind === 'op.join' && item.value.left.kind === 'var.get' &&
                    item.value.left.variable.id === item.variable.id && item.value.left.variable.scope === item.variable.scope &&
                    item.value.right.kind === 'constant') {
                    // 连续追加字面量。让步后重新读取变量，遇到非字符串时从剩余次数回到原循环。
                    const v = this.referenceVariable(item.variable) + '.value';
                    const suffix = this.descendInput(item.value.right).asString();
                    const n = this.localVariables.next();
                    this.source += `${init};\nif (${i} >= 32 && ${i} <= 2147483647 && Number.isInteger(${i})) {\n`;
                    this.source += `while (${i} > 0 && typeof ${v} === 'string' && ${v}.length + ${suffix}.length * ${i} <= 16777216) {\n`;
                    this.source += `var ${n} = ${this.warpTimer ? 'Math.min(stuckCounter,' + i + ')' : i};\n`;
                    this.source += `${v} += ${suffix}.repeat(${n}); ${i} -= ${n};\n`;
                    if (this.warpTimer) this.source += `if ((stuckCounter -= ${n}) === 0 && checkWarpTime()) yield;\n`;
                    this.source += '}\n}\n';
                    init = '';
                }
                if (item && item.kind === 'list.add' && !item.list.isCloud && item.item.kind === 'constant' &&
                    Number.isFinite(Number(item.item.value))) {
                    const list = this.referenceVariable(item.list);
                    const value = this.descendInput(item.item).asSafe();
                    const n = this.localVariables.next();
                    // 同值连续追加，分批写入；让步前同步列表监视器。
                    this.source += `${init};\nif (${i} >= 64 && ${i} <= 2147483647 && Number.isInteger(${i})) {\n`;
                    this.source += `do { var ${n} = ${this.warpTimer ? 'Math.min(stuckCounter,' + i + ')' : i};\n`;
                    this.source += `${i} -= ${n};\n`;
                    if (this.warpTimer) this.source += `stuckCounter -= ${n};\n`;
                    this.source += `for (; ${n} >= 8; ${n} -= 8) ${list}.value.push(${Array(8).fill(value).join(',')});\n`;
                    this.source += `while (${n}-- > 0) ${list}.value.push(${value});\n`;
                    this.source += `${list}._monitorUpToDate = false;\n`;
                    if (this.warpTimer) this.source += 'if (stuckCounter === 0 && checkWarpTime()) yield;\n';
                    this.source += `} while (${i} > 0);\n}\n`;
                    init = '';
                }
                const numeric = require('./numeric-loop');
                const body = JSGenerator.inlining ? numeric.expand(node.do, this.ir.procedures) : node.do;
                const kernel = numeric.create(body, this.target.runtime.compilerOptions.numericBackend);
                if (kernel) {
                    this.generateKernel(kernel, i, init);
                    init = '';
                }
            }
            if (init && profiles && ExtensionCompile.enabled && this.isWarp && !labels) {
                for (const profile of profiles.values()) {
                    const plan = profile.specialize(this, node.do, i);
                    if (!plan) continue;
                    this.source += `${init};\n`;
                    this.generateNumericLoop(plan, i);
                    init = '';
                    break;
                }
            }
            if (labels) this.source += `${labels.loop}: `;
            this.source += `for (${init}; ${i} >= 0.5; ${i}--) {\n`;
            this.descendLoopBody(labels, node.do);
            this.closeLoop(labels);
            this.yieldLoop();
            this.source += `}\n`;
            if (local) this.source += '}\n';
            break;
        }
        case 'control.stopAll':
            this.source += 'runtime.stopAll();\n';
            this.retire();
            break;
        case 'control.stopOthers':
            this.source += 'runtime.stopForTarget(target, thread);\n';
            break;
        case 'control.stopScript':
            this.stopScript();
            break;
        case 'control.waitFrames': {
            const frames = this.localVariables.next();
            this.source += `var ${frames} = Math.round(${this.descendInput(node.frames).asNumber()});\n`;
            this.source += `for (; ${frames} > 0; ${frames}--) {\n`;
            // 等到下一帧：STATUS_YIELD_TICK 在 warp 模式里也不会被立刻接着跑
            this.source += 'thread.status = 3;\n';
            this.source += 'yield;\n';
            this.source += '}\n';
            this.yielded();
            break;
        }
        case 'control.setCloneLayer':
            this.source += `target.cloneLayerSide = '${node.side === 'front' ? 'front' : 'behind'}';\n`;
            break;
        case 'control.wait': {
            const duration = this.localVariables.next();
            this.source += `thread.timer = timer();\n`;
            this.source += `var ${duration} = Math.max(0, 1000 * ${this.descendInput(node.seconds).asNumber()});\n`;
            this.requestRedraw();
            // 原生等待不走兼容层；输入求值后补上仿真栈的位置，否则箭头会留在上一个 think 等块。
            this.source += `thread.stack[0] = "${sanitize(node.id)}";\n`;
            const sleep = this.kernels && !this.isWarp;
            if (sleep) this.source += `thread.sleepDuration = ${duration};\n`;
            // always yield at least once, even on 0 second durations
            this.yieldNotWarp();
            this.source += `while (thread.timer.timeElapsed() < ${duration}) {\n`;
            this.yieldStuckOrNotWarp();
            this.source += '}\n';
            if (sleep) this.source += 'thread.sleepDuration = 0;\n';
            this.source += 'thread.timer = null;\n';
            break;
        }
        case 'control.waitUntil': {
            this.resetVariableInputs();
            this.source += `while (!${this.descendInput(node.condition).asBoolean()}) {\n`;
            // 条件里的兼容层报告器也会改写仿真栈，所以每次让出前都恢复等待块的位置。
            this.source += `thread.stack[0] = "${sanitize(node.id)}";\n`;
            this.yieldStuckOrNotWarp();
            this.source += `}\n`;
            break;
        }
        case 'control.while': {
            this.resetVariableInputs();
            const labels = this.openLoop(node.do);
            const loopStart = this.source.length;
            if (labels) this.source += `${labels.loop}: `;
            this.source += `while (${this.descendInput(node.condition).asBoolean()}) {\n`;
            const bodyStart = this.source.length;
            this.descendLoopBody(labels, node.do);
            const bodyEnd = this.source.length;
            this.closeLoop(labels);
            if (node.warpTimer) {
                this.yieldStuckOrNotWarp();
            } else {
                this.yieldLoop();
            }
            this.source += `}\n`;
            if (labels === null && this.canDirectLoop(node)) {
                const body = this.source.slice(bodyStart, bodyEnd);
                if (!DIRECT_LOOP_BLOCKERS.test(body)) {
                    const fn = this.localVariables.next();
                    let bind = '';
                    if (this.kernels && this.target.runtime.compilerOptions.numericBackend !== 'off') {
                        const numeric = require('./numeric-loop');
                        const stack = JSGenerator.inlining ? numeric.expand(node.do, this.ir.procedures) : node.do;
                        const kernel = numeric.batch(stack, this.target.runtime.compilerOptions.numericBackend, this.target.runtime.numericWorkers);
                        if (kernel && this.script.stack.length === 1 && this.script.stack[0] === node) {
                            // 单一纯循环没有需要跨帧保存的局部状态，入口函数本身就是下一轮的续体。
                            this.repeatEntry = true;
                            this.bindBatch(kernel);
                            this.source = this.source.slice(0, loopStart) + body + 'return;\n';
                            break;
                        }
                        if (kernel) {
                            const name = '$kernels[' + (this.kernels.push(kernel) - 1) + ']';
                            const slots = kernel.variables.map(v => this.referenceVariableSlot(v));
                            const local = this.localVariables.next();
                            this.kernelSetup += `const ${local} = ${name}.bind([${slots.join(',')}]);\n`;
                            bind = `if (${local}) { ${fn}.slots = ${local}; ${fn}.batch = ${name}; }\n`;
                        }
                    }
                    this.source = `${this.source.slice(0, loopStart)}const ${fn} = () => {\n${body}};\n` + bind +
                        `thread.loopBody = ${fn};\nwhile (true) {\n${fn}();\nyield;\n}\n`;
                }
            }
            break;
        }
        case 'control.exitLoop': {
            const labels = this.loopExits[this.loopExits.length - 1];
            // 不在循环里（或者隔着函数边界）什么都不做，和解释器一致
            if (labels) {
                this.source += `break ${node.skipIteration ? labels.body : labels.loop};\n`;
            }
            break;
        }
        case 'control.warp': {
            /*
             * 瞬时执行：身体就地展开，生成期间当 warp 脚本处理 —— 循环末尾不发
             * yield（开着 warp 计时器时是 `if (isStuck()) yield;`），和 descendBranchClosure
             * 给开了「运行时不刷新屏幕」的 C 型自制积木做的一样。不包成函数，所以身体里的
             * 「跳出循环」照样跳到外面那层循环，和解释器一致。
             */
            const savedWarp = this.isWarp;
            this.isWarp = true;
            this.descendStack(node.do, new Frame(false));
            this.isWarp = savedWarp;
            break;
        }

        case 'counter.clear':
            this.source += 'runtime.ext_scratch3_control._counter = 0;\n';
            break;
        case 'counter.increment':
            this.source += 'runtime.ext_scratch3_control._counter++;\n';
            break;

        case 'hat.edge':
            this.isInHat = true;
            this.source += '{\n';
            // 运行时已经在线程外求过条件、边沿触发了才建的这条线程（Runtime._pollEdgeHats）：不再求一遍，也不再让出
            this.source += 'if (thread.edgePrefired) {\nthread.edgePrefired = false;\n} else {\n';
            // For exact Scratch parity, evaluate the input before checking old edge state.
            // Can matter if the input is not instantly evaluated.
            this.source += `const resolvedValue = ${this.descendInput(node.condition).asBoolean()};\n`;
            this.source += `const id = "${sanitize(node.id)}";\n`;
            this.source += 'const hasOldEdgeValue = target.hasEdgeActivatedValue(id);\n';
            this.source += `const oldEdgeValue = target.updateEdgeActivatedValue(id, resolvedValue);\n`;
            this.source += `const edgeWasActivated = hasOldEdgeValue ? (!oldEdgeValue && resolvedValue) : resolvedValue;\n`;
            this.source += `if (!edgeWasActivated) {\n`;
            this.retire();
            this.source += '}\n';
            this.source += 'yield;\n';
            this.source += '}\n';
            // 预先求过的线程没在 startHats 里跑过这一段，调度器第一次走它时直接进脚本体：和老路「hat 那一步让出、
            // 下一次从让出处接着走」落在同一处
            this.source += '}\n';
            this.isInHat = false;
            break;
        case 'hat.predicate':
            this.isInHat = true;
            this.source += `if (!${this.descendInput(node.condition).asBoolean()}) {\n`;
            this.retire();
            this.source += '}\n';
            this.source += 'yield;\n';
            this.isInHat = false;
            break;

        case 'event.broadcast':
            this.source += `startHats("event_whenbroadcastreceived", { BROADCAST_OPTION: ${this.descendInput(node.broadcast).asString()} }${this.broadcastArgsSource(node)});\n`;
            this.resetVariableInputs();
            break;
        case 'event.broadcastAndWait':
            this.source += `yield* waitThreads(startHats("event_whenbroadcastreceived", { BROADCAST_OPTION: ${this.descendInput(node.broadcast).asString()} }${this.broadcastArgsSource(node)}));\n`;
            this.yielded();
            break;

        case 'list.add': {

            const list = this.referenceVariable(node.list);
            const value = this.descendInput(node.item).asSafe();
            this.source += `${list}.value.push(${value});\n`;
            this.source += `${list}._monitorUpToDate = false;\n`;

            if (node.list.isCloud) {
                this.source += `runtime.ioDevices.cloud.requestUpdateVariable("${sanitize(node.list.name)}", ${list}.value);\n`;
            }
            break;
        }
        case 'list.delete': {
            const list = this.referenceVariable(node.list);
            const index = this.descendInput(node.index);
            if (index instanceof ConstantInput) { // optimize delete at first and last
                if (index.constantValue === 'last') {
                    this.source += `${list}.value.pop();\n`;
                    this.source += `${list}._monitorUpToDate = false;\n`;
                } else if (+index.constantValue === 1) {
                    this.source += `${list}.value.shift();\n`;
                    this.source += `${list}._monitorUpToDate = false;\n`;
                } else {
                    this.source += `listDelete(${list}, ${index.asUnknown()});\n`;
                }
                // do not need a special case for all as that is handled in IR generation (list.deleteAll)
            } else {
                this.source += `listDelete(${list}, ${index.asUnknown()});\n`;
            }
            if (node.list.isCloud) {
                this.source += `runtime.ioDevices.cloud.requestUpdateVariable("${sanitize(node.list.name)}", ${list}.value);\n`;
            }
            break;
        }
        case 'list.deleteAll': {
            const list = this.referenceVariable(node.list);
            this.source += `${list}.value = [];\n`;
            this.source += `${list}._monitorUpToDate = false;\n`;
            if (node.list.isCloud) {
                this.source += `runtime.ioDevices.cloud.requestUpdateVariable("${sanitize(node.list.name)}", ${list}.value);\n`;
            }
            break;
        }
        case 'list.hide':
            this.source += `runtime.monitorBlocks.changeBlock({ target, id: "${sanitize(node.list.id)}", element: "checkbox", value: false }, runtime);\n`;
            break;
        case 'list.insert': {
            const list = this.referenceVariable(node.list);
            const index = this.descendInput(node.index);
            const item = this.descendInput(node.item);
            if (index instanceof ConstantInput && +index.constantValue === 1) { // optimize insert at first
                this.source += `${list}.value.unshift(${item.asSafe()});\n`;
                this.source += `${list}._monitorUpToDate = false;\n`;
            } else {
                this.source += `listInsert(${list}, ${index.asUnknown()}, ${item.asSafe()});\n`;
            }
            if (node.list.isCloud) {
                this.source += `runtime.ioDevices.cloud.requestUpdateVariable("${sanitize(node.list.name)}", ${list}.value);\n`;
            }
            break;
        }
        case 'list.replace': {
            const list = this.referenceVariable(node.list);
            const write = this.frames.some(frame => frame.isLoop) ?
                this.evaluateOnce(jsexecute.listWriter(list)) : 'listReplace';
            this.source += `${write}(${list}, ${this.descendInput(node.index).asUnknown()}, ${this.descendInput(node.item).asSafe()});\n`;
            if (node.list.isCloud) {
                this.source += `runtime.ioDevices.cloud.requestUpdateVariable("${sanitize(node.list.name)}", ${list}.value);\n`;
            }
            break;
        }

        case 'list.show':
            this.source += `runtime.monitorBlocks.changeBlock({ target, id: "${sanitize(node.list.id)}", element: "checkbox", value: true }, runtime);\n`;
            break;

        case 'looks.backwardLayers':
            if (!this.target.isStage) {
                this.source += `target.goBackwardLayers(${this.descendInput(node.layers).asNumber()});\n`;
            }
            break;
        case 'looks.clearEffects':
            this.source += 'target.clearEffects();\n';
            break;
        case 'looks.changeEffect':
            if (Object.prototype.hasOwnProperty.call(this.target.effects, node.effect)) {
                this.source += `target.setEffect("${sanitize(node.effect)}", runtime.ext_scratch3_looks.clampEffect("${sanitize(node.effect)}", ${this.descendInput(node.value).asNumber()} + target.effects["${sanitize(node.effect)}"]));\n`;
            }
            break;
        case 'looks.changeSize':
            this.source += `target.setSize(target.size + ${this.descendInput(node.size).asNumber()});\n`;
            break;
        case 'looks.forwardLayers':
            if (!this.target.isStage) {
                this.source += `target.goForwardLayers(${this.descendInput(node.layers).asNumber()});\n`;
            }
            break;
        case 'looks.goToBack':
            if (!this.target.isStage) {
                this.source += 'target.goToBack();\n';
            }
            break;
        case 'looks.goToFront':
            if (!this.target.isStage) {
                this.source += 'target.goToFront();\n';
            }
            break;
        case 'looks.hide':
            this.source += 'target.setVisible(false);\n';
            this.source += 'runtime.ext_scratch3_looks._renderBubble(target);\n';
            break;
        case 'looks.nextBackdrop':
            this.source += 'runtime.ext_scratch3_looks._setBackdrop(stage, stage.currentCostume + 1, true);\n';
            break;
        case 'looks.nextCostume':
            this.source += 'target.setCostume(target.currentCostume + 1);\n';
            break;
        case 'looks.previousCostume':
            this.source += 'target.setCostume(target.currentCostume - 1);\n';
            break;
        case 'looks.previousBackdrop':
            this.source += 'runtime.ext_scratch3_looks._setBackdrop(stage, stage.currentCostume - 1, true);\n';
            break;
        case 'looks.setEffect':
            if (Object.prototype.hasOwnProperty.call(this.target.effects, node.effect)) {
                this.source += `target.setEffect("${sanitize(node.effect)}", runtime.ext_scratch3_looks.clampEffect("${sanitize(node.effect)}", ${this.descendInput(node.value).asNumber()}));\n`;
            }
            break;
        case 'looks.setSize':
            this.source += `target.setSize(${this.descendInput(node.size).asNumber()});\n`;
            break;
        case 'looks.show':
            this.source += 'target.setVisible(true);\n';
            this.source += 'runtime.ext_scratch3_looks._renderBubble(target);\n';
            break;
        case 'looks.switchBackdrop':
            this.source += `runtime.ext_scratch3_looks._setBackdrop(stage, ${this.descendInput(node.backdrop).asSafe()});\n`;
            break;
        case 'looks.switchCostume':
            this.source += `runtime.ext_scratch3_looks._setCostume(target, ${this.descendInput(node.costume).asSafe()});\n`;
            break;

        case 'motion.changeX':
            this.source += `target.setXY(target.x + ${this.descendInput(node.dx).asNumber()}, target.y);\n`;
            break;
        case 'motion.changeY':
            this.source += `target.setXY(target.x, target.y + ${this.descendInput(node.dy).asNumber()});\n`;
            break;
        case 'motion.moveInDirection':
            this.source += `runtime.ext_scratch3_motion._moveInDirection(${this.descendInput(node.direction).asNumber()}, ` +
                `${this.descendInput(node.steps).asNumber()}, target);\n`;
            break;
        case 'motion.changeXY':
            this.source += `target.setXY(target.x + ${this.descendInput(node.dx).asNumber()}, ` +
                `target.y + ${this.descendInput(node.dy).asNumber()});\n`;
            break;
        case 'motion.ifOnEdgeBounce':
            this.source += `runtime.ext_scratch3_motion._ifOnEdgeBounce(target);\n`;
            break;
        case 'motion.setDirection':
            this.source += `target.setDirection(${this.descendInput(node.direction).asNumber()});\n`;
            break;
        case 'motion.setRotationCenterOffset':
            this.source += `target.setRotationCenterOffset(${this.descendInput(node.x).asNumber()}, ` +
                `${this.descendInput(node.y).asNumber()});\n`;
            break;

        case 'looks.goToLayer':
            this.source += `target.goToLayer(${this.descendInput(node.layer).asNumber()});\n`;
            break;
        case 'looks.setStretch':
            this.source += `target.setStretch(${this.descendInput(node.x).asNumber()}, ` +
                `${this.descendInput(node.y).asNumber()});\n`;
            break;
        case 'looks.changeStretch':
            this.source += `target.setStretch(target.stretch[0] + ${this.descendInput(node.x).asNumber()}, ` +
                `target.stretch[1] + ${this.descendInput(node.y).asNumber()});\n`;
            break;
        case 'looks.setStretchX':
            this.source += `target.setStretch(${this.descendInput(node.x).asNumber()}, target.stretch[1]);\n`;
            break;
        case 'looks.changeStretchX':
            this.source += `target.setStretch(target.stretch[0] + ${this.descendInput(node.dx).asNumber()}, ` +
                `target.stretch[1]);\n`;
            break;
        case 'looks.setStretchY':
            this.source += `target.setStretch(target.stretch[0], ${this.descendInput(node.y).asNumber()});\n`;
            break;
        case 'looks.changeStretchY':
            this.source += `target.setStretch(target.stretch[0], ` +
                `target.stretch[1] + ${this.descendInput(node.dy).asNumber()});\n`;
            break;
        case 'looks.setBubbleStyle':
            this.source += `runtime.ext_scratch3_looks._setBubbleStyle(target, "${sanitize(node.style)}");\n`;
            break;
        case 'looks.setBubbleColor':
            this.source += `runtime.ext_scratch3_looks._setBubbleColor(target, "${sanitize(node.part)}", ` +
                `${this.descendInput(node.color).asColor()});\n`;
            break;

        case 'sound.control':
            this.source += `runtime.ext_scratch3_sound._control(target, "${sanitize(node.action)}", ` +
                `${this.descendInput(node.sound).asSafe()});\n`;
            break;
        case 'sound.playFrom':
            this.source += `runtime.ext_scratch3_sound._playFrom(target, ${this.descendInput(node.sound).asSafe()}, ` +
                `${this.descendInput(node.seconds).asNumber()});\n`;
            break;
        case 'sound.setTag':
            this.source += `runtime.ext_scratch3_sound._setTag(target, ${this.descendInput(node.sound).asSafe()}, ` +
                `"${sanitize(node.action)}", ${this.descendInput(node.tag).asSafe()});\n`;
            break;
        case 'sound.setTagVolume':
            this.source += `runtime.ext_scratch3_sound._setTagVolume(${this.descendInput(node.tag).asSafe()}, ` +
                `${this.descendInput(node.volume).asNumber()});\n`;
            break;
        case 'sound.changeTagVolume':
            this.source += `runtime.ext_scratch3_sound._changeTagVolume(${this.descendInput(node.tag).asSafe()}, ` +
                `${this.descendInput(node.volume).asNumber()});\n`;
            break;
        case 'sound.tagControl':
            this.source += `runtime.ext_scratch3_sound._tagControl(${this.descendInput(node.tag).asSafe()}, ` +
                `"${sanitize(node.action)}");\n`;
            break;
        /*
         * 原来走兼容层的几块声音积木，直接调积木本体（和解释器同一个函数）。输入交原值（asSafe，和兼容层交给
         * 积木的一样），转换在本体里做：Cast.toNumber 的 -0、NaN 当 0 这些细节就不用在这里再抄一遍。
         * 不认识的音效名在本体里什么都不做，但输入照样求值。
         */
        case 'sound.setEffect':
            this.source += `runtime.ext_scratch3_sound._updateEffectOf(target, "${sanitize(node.effect)}", ` +
                `${this.descendInput(node.value).asSafe()}, ${node.change});\n`;
            break;
        case 'sound.clearEffects':
            this.source += 'runtime.ext_scratch3_sound._clearEffectsForTarget(target);\n';
            break;
        case 'sound.setVolume':
            this.source += `runtime.ext_scratch3_sound._setVolumeOf(target, ${this.descendInput(node.volume).asSafe()}, ${node.change});\n`;
            break;
        case 'sound.stopAll':
            // 调的就是兼容层会调的那个函数（irgen 已经确认它还是 VM 自己的），只是不进兼容层
            this.source += `${this.evaluateOnce('runtime.getOpcodeFunction("sound_stopallsounds")')}();\n`;
            break;
        case 'sensing.setDragMode':
            this.source += `target.setDraggable(${node.draggable});\n`;
            break;
        case 'motion.glide':
        case 'motion.glideTo':
            this.descendGlide(node);
            break;

        case 'motion.setRotationStyle':
            this.source += `target.setRotationStyle("${sanitize(node.style)}");\n`;
            break;
        case 'motion.setX': // fallthrough
        case 'motion.setY': // fallthrough
        case 'motion.setXY': {
            this.descendedIntoModulo = false;
            const x = 'x' in node ? this.descendInput(node.x).asNumber() : 'target.x';
            const y = 'y' in node ? this.descendInput(node.y).asNumber() : 'target.y';
            this.source += `target.setXY(${x}, ${y});\n`;
            if (this.descendedIntoModulo) {
                this.source += `if (target.interpolationData) target.interpolationData = null;\n`;
            }
            break;
        }
        case 'motion.follow': {
            const to = this.descendInput(node.to).asString();
            const dx = this.descendInput(node.dx).asNumber();
            const dy = this.descendInput(node.dy).asNumber();
            this.source += `runtime.setFollowTarget(target, ${to}, ${dx}, ${dy}, "${sanitize(node.mode)}", "${sanitize(node.onDelete)}");\n`;
            break;
        }
        case 'motion.unfollow':
            this.source += `runtime.clearFollowTarget(target);\n`;
            break;
        /*
         * 补帧控制，见 blocks/scratch3_interpolation.js。
         *
         * 全是纯赋值：没有 yield、不碰线程状态，所以直接生成语句，不走兼容层。
         */
        case 'interpolation.setMode':
            this.source += `target.interpolationMode = "${sanitize(node.mode)}";\n`;
            if (node.mode === 'off') {
                // 关掉要立刻生效：快照还留着的话，这一帧剩下的动画帧还会按它把角色画在半路上
                this.source += 'target.interpolationData = null;\n';
            }
            break;
        case 'interpolation.snap':
            this.source += `target.snapInterpolation("${sanitize(node.what)}");\n`;
            break;
        case 'interpolation.gotoXY': {
            const snapX = this.descendInput(node.x).asNumber();
            const snapY = this.descendInput(node.y).asNumber();
            this.source += `target.setXY(${snapX}, ${snapY});\n`;
            this.source += 'target.snapInterpolation("position");\n';
            break;
        }
        case 'interpolation.pointInDirection':
            this.source += `target.setDirection(${this.descendInput(node.direction).asNumber()});\n`;
            this.source += 'target.snapInterpolation("direction");\n';
            break;
        case 'interpolation.setSize':
            this.source += `target.setSize(${this.descendInput(node.size).asNumber()});\n`;
            this.source += 'target.snapInterpolation("size");\n';
            break;
        case 'interpolation.setEffect': {
            // 夹紧规则和解释执行那一份一样，见 blocks/scratch3_interpolation.js
            const raw = this.descendInput(node.value).asNumber();
            const clamped = node.effect === 'ghost' ?
                `Math.min(100, Math.max(0, ${raw}))` :
                node.effect === 'brightness' ?
                    `Math.min(100, Math.max(-100, ${raw}))` : raw;
            this.source += `target.setEffect("${sanitize(node.effect)}", ${clamped});\n`;
            this.source += 'target.snapInterpolation("effects");\n';
            break;
        }
        case 'interpolation.setTolerance':
            this.source += `target.interpolationTolerance = Math.max(0, ${this.descendInput(node.tolerance).asNumber()});\n`;
            break;
        case 'motion.step':
            this.source += `runtime.ext_scratch3_motion._moveSteps(${this.descendInput(node.steps).asNumber()}, target);\n`;
            break;
        case 'motion.movegrid':
            this.source += `runtime.ext_scratch3_motion._moveSteps(${this.descendInput(node.grids).asNumber() * 40}, target);\n`;

        case 'noop':
            break;
        case 'noop':
            return new TypedInput('""', TYPE_STRING);

        case 'pen.clear':
            this.source += `${PEN_EXT}.clear();\n`;
            break;
        case 'pen.down':
            this.source += `${PEN_EXT}._penDown(target);\n`;
            break;
        case 'pen.changeParam':
            this.source += `${PEN_EXT}._setOrChangeColorParam(${this.descendInput(node.param).asString()}, ${this.descendInput(node.value).asNumber()}, ${PEN_STATE}, true);\n`;
            break;
        case 'pen.changeSize':
            this.source += `${PEN_EXT}._changePenSizeBy(${this.descendInput(node.size).asNumber()}, target);\n`;
            break;
        case 'pen.legacyChangeHue':
            this.source += `${PEN_EXT}._changePenHueBy(${this.descendInput(node.hue).asNumber()}, target);\n`;
            break;
        case 'pen.legacyChangeShade':
            this.source += `${PEN_EXT}._changePenShadeBy(${this.descendInput(node.shade).asNumber()}, target);\n`;
            break;
        case 'pen.legacySetHue':
            this.source += `${PEN_EXT}._setPenHueToNumber(${this.descendInput(node.hue).asNumber()}, target);\n`;
            break;
        case 'pen.legacySetShade':
            this.source += `${PEN_EXT}._setPenShadeToNumber(${this.descendInput(node.shade).asNumber()}, target);\n`;
            break;
        case 'pen.setColor':
            this.source += `${PEN_EXT}._setPenColorToColor(${this.descendInput(node.color).asColor()}, target);\n`;
            break;
        case 'pen.setParam':
            this.source += `${PEN_EXT}._setOrChangeColorParam(${this.descendInput(node.param).asString()}, ${this.descendInput(node.value).asNumber()}, ${PEN_STATE}, false);\n`;
            break;
        case 'pen.setSize':
            this.source += `${PEN_EXT}._setPenSizeTo(${this.descendInput(node.size).asNumber()}, target);\n`;
            break;
        case 'pen.stamp':
            this.source += `${PEN_EXT}._stamp(target);\n`;
            break;
        case 'pen.stampSprite':
            // 「本角色」是常量时就是原版「图章」那一句
            if (node.sprite.kind === 'constant' && node.sprite.value === '_myself_') {
                this.source += `${PEN_EXT}._stamp(target);\n`;
            } else {
                this.source += `${PEN_EXT}._stampSprite(target, ${this.descendInput(node.sprite).asString()});\n`;
            }
            break;
        case 'pen.up':
            this.source += `${PEN_EXT}._penUp(target);\n`;
            break;
        case 'procedures.call': {
            if (this.tryInlineProcedure(node)) break;
            const source = this.descendProcedure(node);
            if (!source) break;
            this.source += source;
            this.source += '\n';
            // Variable input types may have changes after a procedure call.
            this.resetVariableInputs();
            break;
        }
        case 'procedures.callAsync': {
            /*
             * 异步运行的自制积木：参数在这里求值，交给 runtime 另起一条线程（engine/async-procedure.js），
             * 新线程直接用这份编译结果里被调用者那一版过程函数。调用处不让出、不等。
             */
            const args = node.arguments.map(input => this.descendInput(input).asSafe()).join(', ');
            this.source += `runtime.startAsyncProcedure(thread, "${sanitize(node.code)}", null, [${args}], "${sanitize(node.variant)}");\n`;
            break;
        }
        case 'procedures.return' :
            this.stopScriptAndReturn(this.descendInput(node.value).asSafe());
            break;

        case 'procedures.runBranch': {
            /*
             * 身体就是第 index 个参数，值是一个函数。
             *
             * typeof 那一下是给「C 口是空的」和「老作品里这块调用还没有这个口」兜底：
             * 那时传进来的不是函数，直接跳过，一次分配都不做。
             *
             * 返回值决定后面怎么走：一口气跑完的身体编成普通函数，调完就结束；会让出的
             * 身体编成生成器，返回一个迭代器，交给 yield* 一格一格代理（见
             * descendBranchClosure）。
             */
            const held = this.localVariables.next();
            // 积木堆参数：这一次交给身体的值，按参数顺序当作闭包的参数传进去
            const values = (node.values || []).map(value => this.descendInput(value).asSafe()).join(', ');
            this.source += `if (typeof p${node.index} === "function") { const ${held} = p${node.index}(${values}); ` +
                `if (${held}) yield* ${held}; }\n`;
            this.yielded();
            break;
        }


        case 'timer.reset':
            this.source += 'runtime.ioDevices.clock.resetProjectTimer();\n';
            break;

        case 'tw.debugger':
            this.source += 'debugger;\n';
            break;

        case 'var.hide':
            this.source += `runtime.monitorBlocks.changeBlock({ target, id: "${sanitize(node.variable.id)}", element: "checkbox", value: false }, runtime);\n`;
            break;
        case 'var.set': {
            const variable = this.descendVariable(node.variable);
            const value = this.descendInput(node.value);
            variable.setInput(value);
            if (variable.numeric) {
                // The analysis proved every write is numeric; the cast is a no-op safety net.
                this.source += `${variable.source} = ${value.asNumberOrNaN()};\n`;
            } else {
                this.source += `${variable.source} = ${value.asSafe()};\n`;
            }
            if (node.variable.isCloud) {
                this.source += `runtime.ioDevices.cloud.requestUpdateVariable("${sanitize(node.variable.name)}", ${variable.source});\n`;
            }
            break;
        }
        case 'var.show':
            this.source += `runtime.monitorBlocks.changeBlock({ target, id: "${sanitize(node.variable.id)}", element: "checkbox", value: true }, runtime);\n`;
            break;

        case 'visualReport': {
            const value = this.localVariables.next();
            this.source += `const ${value} = ${this.descendInput(node.input).asUnknown()};`;
            // blocks like legacy no-ops can return a literal `undefined`
            this.source += `if (${value} !== undefined) runtime.visualReport("${sanitize(this.script.topBlockId)}", ${value});\n`;
            break;
        }

        default:
            log.warn(`JS: Unknown stacked block: ${node.kind}`, node);
            throw new Error(`JS: Unknown stacked block: ${node.kind}`);
        }
    }

    generateKernel (kernel, i, init, indexName = null) {
        const name = '$kernels[' + (this.kernels.push(kernel) - 1) + ']';
        const slots = kernel.variables.map(v => this.referenceVariableSlot(v));
        const values = slots.map(slot => slot + '.v');
        const guards = slots.map(slot => name + '.valid(' + slot + ')');
        const inputs = values.slice();
        let active = 'true';
        if (indexName) {
            const variable = this.referenceVariable(kernel.variables[0]);
            inputs[0] = indexName;
            values[0] = variable + '.value';
            active = variable + '._slot === ' + slots[0];
        }
        // 槽对象在工厂内绑定。不同 ID 若指向同一个槽，仍须逐条写回。
        if (slots.length > 1) guards.push(`new Set([${slots.join(',')}]).size === ${slots.length}`);
        const valid = this.localVariables.next();
        this.kernelSetup += `const ${valid} = ${guards.join(' && ')};\n`;
        const n = this.localVariables.next();
        const result = this.localVariables.next();
        this.source += `${init};\nif (${i} >= 64 && ${i} <= 2147483647 && Number.isInteger(${i}) && ${valid}${indexName ? ' && ' + active : ''}) {\n`;
        this.source += `do { var ${n} = ${this.warpTimer ? 'Math.min(stuckCounter,' + i + ')' : i};\n`;
        this.source += `var ${result} = ${name}.run(${n}, ${inputs.join(', ')});\n`;
        kernel.outputs.forEach((index, j) => {
            const suffix = kernel.outputs.length === 1 ? '' : '[' + j + ']';
            this.source += `${values[index]} = ${result}${suffix};\n`;
        });
        if (indexName) this.source += `${indexName} += ${n};\n`;
        this.source += `${i} -= ${n};\n`;
        if (this.warpTimer) this.source += `if ((stuckCounter -= ${n}) === 0 && checkWarpTime()) yield;\n`;
        this.source += `} while (${i} > 0${indexName && this.warpTimer ? ' && ' + active : ''});\n}\n`;
    }

    /**
     * Compile a Record of input objects into a safe JS string.
     * @param {Record<string, unknown>} inputs
     * @returns {string}
     */
    descendInputRecord (inputs) {
        let result = '{';
        for (const name of Object.keys(inputs)) {
            const node = inputs[name];
            result += `"${sanitize(name)}":${this.descendInput(node).asSafe()},`;
        }
        result += '}';
        return result;
    }

    resetVariableInputs () {
        this.variableInputs = {};
    }

    descendStack (nodes, frame) {
        // Entering a stack -- all bets are off.
        // TODO: allow if/else to inherit values
        this.resetVariableInputs();
        this.pushFrame(frame);

        for (let i = 0; i < nodes.length; i++) {
            if (this.kernels && this.isWarp && !this.warpTimer && nodes[i].kind === 'control.repeat' && i + 1 < nodes.length) {
                const kernel = require('./numeric-loop').fuse(nodes[i], nodes[i + 1], this.target.runtime.compilerOptions.numericBackend);
                if (kernel) {
                    const counter = this.localVariables.next();
                    this.generateKernel(kernel, counter, `var ${counter} = ${Number(nodes[i].times.value)}`);
                    // 槽退化时仍按原顺序分别执行两段循环。
                    this.source += `if (${counter} > 0) {\n`;
                    const saved = this.kernels;
                    this.kernels = null;
                    this.descendStackedBlock(nodes[i]);
                    this.descendStackedBlock(nodes[++i]);
                    this.kernels = saved;
                    this.source += '}\n';
                    continue;
                }
            }
            frame.isLastBlock = i === nodes.length - 1;
            this.descendStackedBlock(nodes[i]);
        }

        // Leaving a stack -- any assumptions made in the current stack do not apply outside of it
        // TODO: in if/else this might create an extra unused object
        this.resetVariableInputs();
        this.popFrame();
    }

    descendVariable (variable) {
        if (Object.prototype.hasOwnProperty.call(this.variableInputs, variable.id)) {
            return this.variableInputs[variable.id];
        }
        const input = variable.numeric ?
            new VariableInput(`${this.referenceVariableSlot(variable)}.v`, true) :
            new VariableInput(`${this.referenceVariable(variable)}.value`);
        this.variableInputs[variable.id] = input;
        return input;
    }

    /**
     * @param {*} variable A numeric variable from the IR.
     * @returns {string} JS name bound to the variable's Float64Array slot.
     */
    referenceVariableSlot (variable) {
        this.variableIds.add(variable.id);
        const scope = variable.scope === 'target' ? 'target' : 'stage';
        // numericSlot, not `._slot`: an instance may have left slot mode since this was compiled, and
        // then reads through its value instead of throwing on null. See numeric-variables.js PlainSlot.
        return this.evaluateOnce(`numericSlot(${scope}.variables["${sanitize(variable.id)}"])`);
    }

    /**
     * 把一段「身体」编译成一个生成器闭包，就地传给 C 型积木的过程函数。
     *
     * 身体在**调用处**编译，所以它里面的参数椭圆、变量、造型全都按调用处解析 —— 这正是
     * 这个功能要的语义，而且是白捡的：不需要运行期的作用域重定向。
     *
     * 两处状态要临时换掉再换回来：
     *
     *   - `isWarp` 取被调用者和调用者的并集。C 型积木开了「运行时不刷新屏幕」时，身体
     *     也在不刷新屏幕的状态里跑（和内置的 `重复执行` 一致），编译期就等于不发 yield。
     *   - `branchDepth` 加一，让身体里的「返回」改成抛哨兵而不是 return。
     * @param {object} node 'procedures.branch' 节点。
     * @returns {string} 一段 `function*(){...}` 的源码。
     */
    descendBranchClosure (node) {
        if (!node.stack.length) {
            // 空的 C 口：连闭包都不造。
            return 'null';
        }
        const savedSource = this.source;
        const savedWarp = this.isWarp;
        const calleeWarp = node.calleeWarp;
        // 这个口有积木堆参数：身体闭包带同样多个参数，身体里的椭圆直接读它们（args.bodyParam）
        let params = '';
        if (node.paramScope) {
            node.paramScope.locals = Array.from(node.paramScope.ids.keys(), () => this.localVariables.next());
            params = node.paramScope.locals.join(', ');
        }
        this.source = '';
        if (calleeWarp) {
            this.isWarp = true;
        }
        this.branchDepth++;
        this.loopExits.push(null);
        this.descendStack(node.stack, new Frame(false));
        this.loopExits.pop();
        this.branchDepth--;
        this.isWarp = savedWarp;
        const body = this.source;
        this.source = savedSource;
        /*
         * 身体里没有任何让出的话，编成一个**普通函数**。
         *
         * 生成器每跑一次都要分配一个迭代器对象、再由 yield* 一格一格地代理过去；而一段
         * 「一口气跑完」的身体（没有等待、没有会让出的循环）根本不需要这套机制，直接
         * 调一次就完了。C 型积木最常见的用法正是这种，所以这一下省的是每次循环的固定
         * 开销。`执行 (身体)` 那边看返回值决定要不要代理，两种都认。
         *
         * 判据是生成出来的源码里有没有 yield。用户字符串里正好有 "yield" 这个词时会被
         * 误判成「会让出」—— 那只是退回到生成器，结果仍然正确。
         */
        if (!/\byield\b/.test(body)) {
            return `function (${params}) {\n${body}}`;
        }
        return `function* (${params}) {\n${body}}`;
    }

    /**
     * 把调用处放进「每次读取时重新计算」参数里的那块积木编成一个函数，就地传给过程函数（见 args.lazy）。
     *
     * 和身体闭包（descendBranchClosure）同一个思路：在调用处编译，积木里的参数椭圆、变量按调用处解析；
     * `isWarp` 取被调用者和调用者的并集（定义开着「运行时不刷新屏幕」时，在定义里读参数也不刷新）。
     * 这个函数是在别处、晚些时候调的，所以编之前和编之后都不能沿用此刻推断的变量类型。
     * @param {object} node 'procedures.lazyArgument' 节点。
     * @returns {string} 一个函数表达式的源码：不让出是箭头函数，让出是生成器函数。
     */
    descendLazyArgument (node) {
        const savedSource = this.source;
        const savedWarp = this.isWarp;
        this.source = '';
        if (node.calleeWarp) {
            this.isWarp = true;
        }
        this.resetVariableInputs();
        const value = this.descendInput(node.value).asSafe();
        this.resetVariableInputs();
        const prelude = this.source;
        this.source = savedSource;
        this.isWarp = savedWarp;
        if (/\byield\b/.test(prelude) || /\byield\b/.test(value)) {
            return `(function* () {\n${prelude}return ${value};\n})`;
        }
        return prelude ? `(() => {\n${prelude}return ${value};\n})` : `(() => (${value}))`;
    }

    descendProcedure (node) {
        const procedureCode = node.code;
        const procedureVariant = node.variant;
        // Do not generate any code for empty procedures.
        const procedureData = this.ir.procedures[procedureVariant];
        if (procedureData.stack === null) {
            return '';
        }
        // Only include arguments if the procedure accepts any.
        let joinedArgs = '';
        const inputs = [];
        if (procedureData.arguments.length) {
            const args = [];
            for (const input of node.arguments) {
                const descended = this.descendInput(input);
                inputs.push(descended);
                args.push(descended.asSafe());
            }
            joinedArgs = args.join(',');
        }
        const procedureReference = this.procedureReference(node, procedureData, inputs);
        const yieldForRecursion = !this.isWarp && procedureCode === this.script.procedureCode;
        let source = '';

        // for stack
        if (node.kind === 'procedures.call') {
            if (yieldForRecursion) {
                this.yieldNotWarp();
            }
            if (procedureData.yields) {
                source += 'yield* ';
            }
            source += `${procedureReference}(${joinedArgs});`;
            return source;
        }

        // for input
        if (node.kind === 'procedures.callWithReturn'){
            const yieldForHat = this.isInHat;
            if (yieldForRecursion || yieldForHat) {
                const runtimeFunction = procedureData.yields ? 'yieldThenCallGenerator' : 'yieldThenCall';
                return `yield* ${runtimeFunction}(${procedureReference}, ${joinedArgs})`;
            }
            if (procedureData.yields) {
                return `yield* ${procedureReference}(${joinedArgs})`;
            }
            return `${procedureReference}(${joinedArgs})`;
        }
    }

    genericReference (variant, reference) {
        this.calledProcedures.add(variant);
        return reference;
    }

    referenceVariable (variable) {
        this.variableIds.add(variable.id);
        if (variable.scope === 'target') {
            return this.evaluateOnce(`target.variables["${sanitize(variable.id)}"]`);
        }
        return this.evaluateOnce(`stage.variables["${sanitize(variable.id)}"]`);
    }

    descendAddonCall (node) {
        const inputs = this.descendInputRecord(node.arguments);
        const blockFunction = `runtime.getAddonBlock("${sanitize(node.code)}").callback`;
        const blockId = `"${sanitize(node.blockId)}"`;
        return `yield* executeInCompatibilityLayer(${inputs}, ${blockFunction}, ${this.isWarp}, false, ${blockId})`;
    }

    evaluateOnce (source) {
        if (Object.prototype.hasOwnProperty.call(this._setupVariables, source)) {
            return this._setupVariables[source];
        }
        const variable = this._setupVariablesPool.next();
        this._setupVariables[source] = variable;
        return variable;
    }

    retire () {
        // After running retire() (sets thread status and cleans up some unused data), we need to return to the event loop.
        // When in a procedure, return will only send us back to the previous procedure, so instead we yield back to the sequencer.
        // Outside of a procedure, return will correctly bring us back to the sequencer.
        if (this.isProcedure) {
            this.source += 'retire(); yield;\n';
        } else {
            this.source += 'retire(); return;\n';
        }
    }

    stopScript () {
        if (this.branchDepth > 0) {
            // 在一段身体里：退的是**写这段身体的那个函数**，不是正在执行它的 C 型积木。
            this.catchesBranchUnwind = true;
            this.source += 'throw {branchUnwind: true, value: ""};\n';
        } else if (this.inlineStack.length) {
            // Leaving an inlined procedure body: jump to the end of its block.
            this.source += `break ${this.inlineStack[this.inlineStack.length - 1].label};\n`;
        } else if (this.isProcedure) {
            this.source += 'return "";\n';
        } else {
            this.retire();
        }
    }

    /**
     * @param {string} valueJS JS code of value to return.
     */
    stopScriptAndReturn (valueJS) {
        if (this.branchDepth > 0) {
            this.catchesBranchUnwind = true;
            this.source += `throw {branchUnwind: true, value: ${valueJS}};\n`;
        } else if (this.inlineStack.length) {
            // A stack call discards the value, but evaluate it for its side effects.
            this.source += `${valueJS};\nbreak ${this.inlineStack[this.inlineStack.length - 1].label};\n`;
        } else if (this.isProcedure) {
            this.source += `return ${valueJS};\n`;
        } else {
            this.retire();
        }
    }

    /**
     * 「在 () 秒内滑行到 x: () y: ()」「在 () 秒内滑行到 [角色]」，照「等待」的写法原生编译。
     *
     * 原来走兼容层：每一 tick 重新进一次兼容层生成器、init 一次积木工具、读写一次 stackFrame，每次滑行还建一个
     * Timer。行为照 scratch3_motion 的 glide / glideTo 逐条抄（和兼容层一 tick 不差）：
     * - 计时器是**墙钟**（new Timer()，不是场景时钟），和 glide 本体一样；暂停场景里滑行会跳，这是原有行为。
     * - 时长 ≤ 0 不让出，当场到终点。否则这一 tick 先让出，之后每 tick：没到时间就按比例放到中间、再让出；
     *   到了就放到终点、接着往下走。加速（warp）时和兼容层一样只在 isStuck() 时让出。
     * - 「滑行到 [角色]」每 tick 都重新问一次目标在哪（getTargetXY），终点却只在第一次定下；问不到（角色没了）
     *   就当场结束，不动。随机位置每 tick 也照样取两次随机数 —— 兼容层就是这样，随机数序列要对得上。
     * - 输入只求值一次，按积木自己列输入的顺序。
     * @param {object} node motion.glide / motion.glideTo 节点。
     */
    descendGlide (node) {
        const values = {};
        for (const name of node.order) {
            const local = this.localVariables.next();
            this.source += `var ${local} = ${this.descendInput(node.inputs[name]).asSafe()};\n`;
            values[name] = local;
        }
        // 兼容层每次进积木都把仿真栈顶换成这块（调试箭头、发光看它）
        this.source += `thread.stack[0] = "${sanitize(node.id)}";\n`;
        const glideTo = node.kind === 'motion.glideTo';
        const xy = this.localVariables.next();
        const timer = this.localVariables.next();
        const secs = this.localVariables.next();
        const sx = this.localVariables.next();
        const sy = this.localVariables.next();
        const ex = this.localVariables.next();
        const ey = this.localVariables.next();
        const elapsed = this.localVariables.next();
        const frac = this.localVariables.next();
        const toNumber = 'globalState.Cast.toNumber';
        const where = `runtime.ext_scratch3_motion._targetXYOf(${values.TO}, target)`;
        if (glideTo) {
            this.source += `var ${xy} = ${where};\n`;
            this.source += `if (${xy}) {\n`;
        }
        this.source += `var ${timer} = new globalState.Timer(); ${timer}.start();\n`;
        this.source += `var ${secs} = ${toNumber}(${values.SECS});\n`;
        this.source += `var ${sx} = target.x, ${sy} = target.y;\n`;
        if (glideTo) {
            this.source += `var ${ex} = ${toNumber}(${xy}[0]), ${ey} = ${toNumber}(${xy}[1]);\n`;
        } else {
            this.source += `var ${ex} = ${toNumber}(${values.X}), ${ey} = ${toNumber}(${values.Y});\n`;
        }
        this.source += `if (${secs} <= 0) {\n`;
        this.source += `target.setXY(${ex}, ${ey});\n`;
        this.source += '} else {\n';
        this.yieldStuckOrNotWarp();
        this.source += 'while (true) {\n';
        if (glideTo) {
            this.source += `if (!${where}) break;\n`;
        }
        this.source += `var ${elapsed} = ${timer}.timeElapsed();\n`;
        this.source += `if (${elapsed} < ${secs} * 1000) {\n`;
        this.source += `var ${frac} = ${elapsed} / (${secs} * 1000);\n`;
        this.source += `target.setXY(${sx} + ${frac} * (${ex} - ${sx}), ${sy} + ${frac} * (${ey} - ${sy}));\n`;
        this.yieldStuckOrNotWarp();
        this.source += '} else {\n';
        this.source += `target.setXY(${ex}, ${ey});\n`;
        this.source += 'break;\n';
        this.source += '}\n';
        this.source += '}\n';
        this.source += '}\n';
        if (glideTo) {
            this.source += '}\n';
        }
        // 让出过，别的脚本可能改了变量
        this.resetVariableInputs();
    }

    // 计时器要求让出时，先扣掉已经执行的这一轮并写回局部值。恢复后重新验证对象、
    // 数字槽和下标配置。验证失败时原循环接管剩余次数，次数表达式只执行一次。
    generateNumericLoop (plan, counter) {
        const paused = this.warpTimer && this.localVariables.next();
        this.source += `do {\n${plan.setup}\nif (!${plan.ready}) break;\n${plan.enter}\n`;
        if (paused) this.source += `let ${paused} = false;\n`;
        this.source += `for (; ${counter} >= 0.5; ${counter}--) {\n`;
        if (plan.check) this.source += `if (!(${plan.check})) break;\n`;
        this.descendLoopBody(null, plan.body);
        if (paused) this.source += `if (isStuck()) { ${counter}--; ${paused} = true; break; }\n`;
        this.source += `}\n${plan.finish}\n`;
        if (paused) {
            this.source += `if (!${paused}) break;\nyield;\n`;
            this.yielded();
        }
        this.source += `} while (${paused ? `${counter} >= 0.5` : 'false'});\n`;
    }

    yieldLoop () {
        if (this.warpTimer) {
            this.yieldStuckOrNotWarp();
        } else {
            this.yieldNotWarp();
        }
    }

    /**
     * Write JS to yield the current thread if warp mode is disabled.
     */
    yieldNotWarp () {
        if (!this.isWarp) {
            this.source += 'yield;\n';
            this.yielded();
        }
    }

    /**
     * Write JS to yield the current thread if warp mode is disabled or if the script seems to be stuck.
     */
    yieldStuckOrNotWarp () {
        if (this.isWarp) {
            this.source += 'if (isStuck()) yield;\n';
        } else {
            this.source += 'yield;\n';
        }
        this.yielded();
    }

    yielded () {
        if (!this.script.yields) {
            throw new Error('Script yielded but is not marked as yielding.');
        }
        // Control may have been yielded to another script -- all bets are off.
        this.resetVariableInputs();
    }

    /**
     * Write JS to request a redraw.
     */
    requestRedraw () {
        this.source += 'runtime.requestRedraw();\n';
    }

    safeConstantInput (value) {
        const unsafe = typeof value === 'string' && this.namesOfCostumesAndSounds.has(value);
        return new ConstantInput(value, !unsafe);
    }

    /**
     * 相同布局的积木复用排序、转义和参数位置。可变参数、菜单字段和旧版积木可能共用 opcode，
     * 只有两组键都按原顺序相同时才能复用。每个 opcode 最多保留最近一种布局。
     * @param {string} opcode 积木类型。
     * @param {string[]} inputs 输入名。
     * @param {string[]} fields 字段名。
     * @returns {object} 排好序的对象键和被字段覆盖的输入位置。
     */
    compatLayout (opcode, inputs, fields) {
        const cached = this.compatLayouts.get(opcode);
        if (cached && inputs.length === cached.inputs.length && fields.length === cached.fields.length &&
            inputs.every((name, i) => name === cached.inputs[i]) &&
            fields.every((name, i) => name === cached.fields[i])) return cached;

        const names = inputs.concat(fields);
        const positions = new Map();
        const hidden = new Set();
        names.forEach((name, i) => {
            if (positions.has(name)) hidden.add(positions.get(name));
            positions.set(name, i);
        });
        let ordered = hidden.size === 0;
        let previousInput = -1;
        const keys = Array.from(positions.keys()).sort().map(name => {
            const index = positions.get(name);
            if (index < inputs.length) {
                if (index < previousInput) ordered = false;
                previousInput = index;
            }
            return {index, prefix: `"${sanitize(name)}":`};
        });
        const layout = {inputs, fields, keys, hidden, ordered};
        // 变长积木可能有任意多个参数。大布局沿用对象调用，避免生成超长的函数形参表。
        if (names.length <= 32) {
            layout.parameters = names.map((name, i) => `, v${i}`).join('');
            layout.properties = keys.map(key => `${key.prefix}v${key.index}`).join(',');
        }
        this.compatLayouts.set(opcode, layout);
        return layout;
    }

    /**
     * 先收集可合并的返回值积木，确认整组可用后才编译输入，避免重复下降有副作用的积木。
     * 第一次调用之后只接受常量和同组的计算结果：被替换的内层方法可能改变后续变量的值。
     * @param {object} root 最外层的积木。
     * @returns {object|null} 按执行顺序排列的计算步骤以及它们依赖的外部输入。
     */
    collectReporters (root) {
        if (!ExtensionCompile.enabled || root.compile ||
            !Object.values(root.inputs).some(input => input.kind === 'compat')) return null;

        const steps = [];
        const inputs = [];
        const lookup = node => {
            if (node.kind !== 'compat' || node.compile) return null;
            const plan = ExtensionExpression.lookup(this.target.runtime.getOpcodeFunction(node.opcode));
            // 带内置调用的表达式依赖词法绑定，只在热点调用点单独验证。
            return plan && !plan.builtins.length ? plan : null;
        };
        // 限制生成函数和回退分支的大小。超长链的内层可以另成一组。
        let remaining = 32;
        const visit = (node, plan) => {
            remaining--;
            const layout = this.compatLayout(node.opcode, Object.keys(node.inputs), Object.keys(node.fields));
            if (layout.hidden.size || layout.parameters === undefined) return null;
            const values = [];
            for (const name of layout.inputs) {
                const input = node.inputs[name];
                if (input.kind === 'constant') {
                    values.push(this.safeConstantInput(input.value).asSafe());
                    continue;
                }
                const nested = remaining && lookup(input);
                if (nested) {
                    const child = visit(input, nested);
                    if (!child) return null;
                    values.push(child);
                } else {
                    if (steps.length || inputs.length >= 16) return null;
                    values.push(`v${inputs.length}`);
                    inputs.push(input);
                }
            }
            for (const name of layout.fields) values.push(`"${sanitize(node.fields[name])}"`);
            const positions = this.expressionPositions(layout, plan);
            if (!positions) return null;
            const result = `r${steps.length}`;
            steps.push({node, plan, layout, values, positions, result});
            return result;
        };
        const plan = lookup(root);
        const last = plan && visit(root, plan);
        return last && steps.length >= 2 ? {inputs, steps, last} : null;
    }

    /**
     * 整组只检查一次线程和每个方法的身份。先保存输入，在回退分支中也使用同一份值。
     * @param {object} root 最外层的积木。
     * @returns {string|null} 调用整组的表达式；无法合并时由调用者逐块编译。
     */
    fuseReporters (root) {
        const group = this.collectReporters(root);
        if (!group) return null;
        const {inputs, steps, last} = group;
        const sources = inputs.map(input => this.descendInput(input).asSafe());
        const parameters = inputs.map((input, i) => `v${i}`);
        const locals = new Map();
        const localFor = name => {
            const local = this.localVariables.next();
            this.hoisted += `let ${local};\n`;
            locals.set(name, local);
            return local;
        };
        const prelude = sources.map((source, i) => `${localFor(parameters[i])} = (${source})`);
        const guards = new Set(['thread.status === 0']);
        for (const arg of parameters) guards.add(primitiveArgument(arg));
        const fast = [];
        const slow = [];
        for (const {node, plan, layout, values, positions, result} of steps) {
            const primitive = this.evaluateOnce(`runtime.getOpcodeFunction("${sanitize(node.opcode)}")`);
            guards.add(this.expressionGuard(primitive, plan));
            const expression = this.evaluateOnce(plan.code);
            const args = positions.map(i => values[i]);
            fast.push(`const ${result} = ${expression}(${args.join(', ')});`);
            const argsSlow = values.map(value => locals.get(value) || value);
            const call = this.generateExtensionCall(layout, argsSlow, primitive, JSON.stringify(node.id), false, false, null);
            slow.push(result === last ? call : `${localFor(result)} = ${call}`);
        }

        const temp = this.getCompatTemps().result;
        const params = ['thread', ...parameters].join(', ');
        let body = `${fast.join(' ')} return ${last};`;
        if (!inputs.length) {
            const once = this.evaluateOnce(`(() => { let value; const compute = () => { ${body} }; return () => value ?? (value = compute()); })()`);
            body = `return ${once}();`;
        }
        // 白名单表达式和通过检查的参数都不会产生 undefined，留作未命中标记。
        // 回退代码留在调用方，只有实际挂起才进入生成器。
        const invoke = this.evaluateOnce(`(${params}) => { if (${[...guards].join(' && ')}) { ${body} } }`);
        const call = `${invoke}(${['thread', ...parameters.map(x => locals.get(x))].join(', ')})`;
        prelude.push(`${temp} = ${call}`, `${temp} !== undefined ? ${temp} : (${slow.join(', ')})`);
        return `(${prelude.join(', ')})`;
    }

    expressionPositions (layout, plan) {
        const names = layout.inputs.concat(layout.fields);
        const positions = plan.slots.map(key => names.indexOf(key));
        return positions.includes(-1) ? null : positions;
    }

    expressionBinding (primitive, plan) {
        return this.evaluateOnce('globalState.bindExtensionExpression && ' +
            `globalState.bindExtensionExpression(${primitive}, ${JSON.stringify(plan.signature)})`);
    }

    expressionGuard (primitive, plan) {
        const binding = this.expressionBinding(primitive, plan);
        const checks = [binding, `${binding}.instance[${JSON.stringify(plan.name)}] === ${binding}.method`];
        plan.helpers.forEach((name, i) => {
            checks.push(`${binding}.instance[${JSON.stringify(name)}] === ${binding}.helpers[${i}]`);
        });
        return checks.join(' && ');
    }

    hotReporter (primitive, plan, positions, layout, fallback) {
        const binding = this.expressionBinding(primitive, plan);
        const arity = layout.inputs.length + layout.fields.length;
        const site = this.evaluateOnce(`globalState.prepareHotReporter ? globalState.prepareHotReporter(${binding}, ` +
            `${JSON.stringify(positions)}, ${arity}, ${fallback}) : {hot: ${fallback}}`);
        const params = `thread, id${layout.parameters}`;
        return this.evaluateOnce(`(${params}) => ${site}.hot ? ${site}.hot(${params}) : ${site}.cold(${params})`);
    }

    /**
     * 输入先按作品顺序计算一次，表达式按参数名取值。仅对基本值走同步分支，
     * 对象转换、方法替换等情形仍经原调用，保留完整的异步处理。
     * @param {object} layout 参数布局。
     * @param {string} primitive 绑定原语的局部变量名。
     * @param {string} opcode 积木类型。
     * @param {string} fallback 普通调用函数。
     * @param {string[]} values 按作品顺序排列的输入源码。
     * @returns {string} 工厂内的调用函数名。
     */
    specializeReporter (layout, primitive, opcode, fallback, values) {
        if (!ExtensionCompile.enabled || layout.hidden.size) return fallback;
        const plan = ExtensionExpression.lookup(this.target.runtime.getOpcodeFunction(opcode));
        if (!plan) return fallback;
        const positions = this.expressionPositions(layout, plan);
        if (!positions) return fallback;
        if (plan.builtins.length) return this.hotReporter(primitive, plan, positions, layout, fallback);
        const expression = this.evaluateOnce(plan.code);
        const args = positions.map(i => `v${i}`);
        const tests = ['thread.status === 0', ...args.map(primitiveArgument), this.expressionGuard(primitive, plan)];
        let compute = `${expression}(${args.join(', ')})`;
        // 不提前跑没走到的分支。纯表达式且参数全是字面量时，首次命中才算一次。
        if (positions.length && positions.every(i => isConstantSource(values[i]))) {
            const constants = positions.map(i => values[i]).join(', ');
            const once = this.evaluateOnce(`(() => { let value; return () => value ?? (value = ${expression}(${constants})); })()`);
            compute = `${once}()`;
        }
        const invoke = this.evaluateOnce(`(thread, id${layout.parameters}) => ${tests.join(' && ')} ? ` +
            `${compute} : ${fallback}(thread, id${layout.parameters})`);
        if (plan.formatsText && positions.some(i => !isConstantSource(values[i]))) {
            return this.hotReporter(primitive, plan, positions, layout, invoke);
        }
        return invoke;
    }

    /**
     * 普通函数比带 yield* 的生成器更容易被浏览器内联。每个操作码和参数布局共用一个
     * 调用点，直接调用已注册的函数，闭包、this 和运行中替换的方法仍由扩展管理器处理。
     * @param {object} layout 当前积木的参数布局。
     * @param {string[]} values 按原顺序求值的输入和字段。
     * @param {string} primitive 已绑定的积木函数。
     * @param {string} id 积木 id 的源码。
     * @param {boolean} setFlags 循环末尾从 Promise 恢复时是否设置标记。
     * @param {boolean} asStatement 是否是命令。
     * @param {?string} opcode 积木类型，组内回退传 null。
     * @returns {string} 调用源码。
     */
    generateExtensionCall (layout, values, primitive, id, setFlags, asStatement, opcode) {
        const util = this.evaluateOnce('globalState.blockUtility');
        // 每个脚本实例只需要一个交接位置。先取走再 yield，挂起期间由生成器自己保管参数。
        const slot = this.evaluateOnce('({pending: null, take() { const it = this.pending; this.pending = null; return it; }})');
        const suspend = this.evaluateOnce(`(id, args, value) => { ${slot}.pending = ` +
            `executeInCompatibilityLayerSlow(value, args, ${primitive}, id, thread, ${this.isWarp}, ${setFlags}); }`);
        // 工厂可以重新绑定线程。当前线程从调用点传入，调度器直接从工厂已有的 runtime 读取。
        const fallback = this.evaluateOnce(`(thread, id${layout.parameters}) => { ` +
            `${util}.init(thread, id, null, runtime.sequencer); const args = {${layout.properties}}; ` +
            `const value = ${primitive}(args, ${util}); ` +
            `if (thread.status !== 0 || isPromise(value)) ${suspend}(id, args, value); return value; }`);
        const invoke = asStatement || !opcode ? fallback : this.specializeReporter(layout, primitive, opcode, fallback, values);
        const call = `${invoke}(${['thread', id, ...values].join(', ')})`;
        if (asStatement) return `${call};\nif (${slot}.pending) yield* ${slot}.take()`;
        const result = this.getCompatTemps().result;
        return `(${result} = ${call}, ${slot}.pending ? (yield* ${slot}.take()) : ${result})`;
    }

    // 声明为同步的脚本可能没有生成器。回退时继续按同步契约处理意外挂起。
    specializeSyncReporter (opcode, layout, opcodeFunction, blockId, inputSources) {
        if (!ExtensionCompile.enabled || layout.hidden.size) return null;
        const plan = ExtensionExpression.lookup(this.target.runtime.getOpcodeFunction(opcode));
        if (!plan || !plan.builtins.length) return null;
        const positions = this.expressionPositions(layout, plan);
        if (!positions) return null;
        const util = this.evaluateOnce('globalState.blockUtility');
        const fallback = this.evaluateOnce(`(thread, id${layout.parameters}) => { ` +
            `${util}.init(thread, id, null, runtime.sequencer); return ${opcodeFunction}({${layout.properties}}, ${util}); }`);
        const invoke = this.hotReporter(opcodeFunction, plan, positions, layout, fallback);
        const call = `${invoke}(${['thread', blockId, ...inputSources].join(', ')})`;
        const result = this.getCompatTemps().result;
        return `(${result} = ${call}, (thread.status !== 0 || isPromise(${result})) ? ` +
            `compatSyncViolation(${result}, thread, "${sanitize(opcode)}") : ${result})`;
    }

    /**
     * Generate a call into the compatibility layer.
     * @param {*} node The "compat" kind node to generate from.
     * @param {boolean} setFlags Whether flags should be set describing how this function was processed.
     * @param {string|null} [frameName] Name of the stack frame variable, if any (CONDITIONAL and LOOP blocks).
     * @param {boolean} [asStatement] True when the call is emitted as a statement rather than used as a value.
     * @returns {string} The JS of the call.
     */
    generateCompatibilityLayerCall (node, setFlags, frameName = null, asStatement = false) {
        const opcode = node.opcode;

        // The inputs object is written with its keys in one fixed order (by name). The order the project file
        // happens to list a block's inputs in differs from one copy of the block to the next, and each order is
        // a different object shape to V8, so a block function used in a dozen places saw a dozen shapes and
        // every property read in it went megamorphic. The contents are the same either way; as before, a field
        // wins over an input of the same name. Inputs are still evaluated in the order the block lists them.
        const inputNames = Object.keys(node.inputs);
        const layout = this.compatLayout(opcode, inputNames, Object.keys(node.fields));
        const inputSources = inputNames.map(name => this.descendInput(node.inputs[name]).asSafe());
        const opcodeFunction = this.evaluateOnce(`runtime.getOpcodeFunction("${sanitize(opcode)}")`);
        const blockId = `"${sanitize(node.id)}"`;
        // 参数位置依照原始顺序，函数内部才按键名排序。被字段覆盖的输入也恰好求值一次。
        for (const name of layout.fields) inputSources.push(`"${sanitize(node.fields[name])}"`);
        if (frameName === null && !node.compile?.sync && layout.parameters !== undefined) {
            return this.generateExtensionCall(layout, inputSources, opcodeFunction, blockId, setFlags, asStatement, opcode);
        }
        if (frameName === null && !asStatement && node.compile?.sync && layout.parameters !== undefined) {
            const call = this.specializeSyncReporter(opcode, layout, opcodeFunction, blockId, inputSources);
            if (call) return call;
        }
        // An object literal evaluates in the order it is written. If sorting changed the order of the inputs,
        // or a field of the same name hides an input (whose value is then never used but still evaluated),
        // every input that is not a plain constant is evaluated first, in the block's own order, into a local.
        let prelude = '';
        if (!layout.ordered) {
            const dynamic = [];
            for (let i = 0; i < inputNames.length; i++) {
                if (!isConstantSource(inputSources[i])) dynamic.push(i);
            }
            for (const i of dynamic) {
                if (layout.hidden.has(i)) {
                    prelude += `${inputSources[i]}, `;
                } else if (dynamic.length > 1) {
                    const local = this.localVariables.next();
                    this.hoisted += `let ${local};\n`;
                    prelude += `${local} = ${inputSources[i]}, `;
                    inputSources[i] = local;
                }
            }
        }
        let inputs = '{';
        for (const {index, prefix} of layout.keys) {
            inputs += `${prefix}${inputSources[index]},`;
        }
        inputs += '}';
        if (prelude) inputs = `(${prelude}${inputs})`;
        if (frameName !== null) {
            // Branch blocks carry loop state across calls in the branch info. Each round is called synchronously
            // (executeInCompatibilityLayerBranch); only a round that waits, yields or stops continues in the generator.
            const temps = this.getCompatTemps();
            return `((${frameName}.branch = executeInCompatibilityLayerBranch(${temps.inputs} = ${inputs}, ${opcodeFunction}, ${blockId}, ${frameName})) === -1 ? ` +
                `(yield* executeInCompatibilityLayer(${temps.inputs}, ${opcodeFunction}, ${this.isWarp}, ${setFlags}, ${blockId}, ${frameName}, true)) : ${frameName}.branch)`;
        }

        // Everything else is called right here, synchronously, from a call site that only ever calls this one
        // block's function: V8 can then inline the extension manager's wrapper and often the block itself, and
        // the inputs object need not escape. The inputs are evaluated before init() so that a nested
        // compatibility-layer reporter cannot leave its own block id on the thread. Only a block that returns
        // a promise, yields or stops the thread continues into the generator, which behaves exactly as the old
        // layer did.
        const temps = this.getCompatTemps();
        const blockUtility = this.evaluateOnce('globalState.blockUtility');
        const call = `${temps.inputs} = ${inputs}, ${blockUtility}.init(thread, ${blockId}, null, runtime.sequencer), ` +
            `${temps.result} = ${opcodeFunction}(${temps.inputs}, ${blockUtility})`;
        const misbehaved = `(thread.status !== 0 || isPromise(${temps.result}))`;
        if (node.compile && node.compile.sync) {
            // Declared sync: the script may be a plain function, so there is no generator to fall into.
            // A block that breaks the promise is reported and patched over, not waited for.
            const violation = `compatSyncViolation(${temps.result}, thread, "${sanitize(opcode)}")`;
            if (asStatement) {
                return `${call};\nif ${misbehaved} ${violation}`;
            }
            return `(${call}, ${misbehaved} ? ${violation} : ${temps.result})`;
        }
        const slow = `yield* executeInCompatibilityLayerSlow(${temps.result}, ${temps.inputs}, ${opcodeFunction}, ` +
            `${blockId}, thread, ${this.isWarp}, ${setFlags})`;
        if (asStatement) {
            return `${call};\nif ${misbehaved} ${slow}`;
        }
        return `(${call}, ${misbehaved} ? (${slow}) : ${temps.result})`;
    }

    /**
     * Expand an extension's `js` template for a compat node (see compiler/extension-compile.js).
     * @param {*} node The compat node, with `compile.js` set.
     * @param {boolean} asStatement True for command / conditional / loop blocks.
     * @returns {Input|string} An Input for expressions, or statement source.
     */
    descendExtensionTemplate (node, asStatement) {
        const spec = node.compile;
        const argKinds = spec.args;
        // Each argument is compiled once, as the type its ArgumentType asks for.
        const inputs = {};
        const constants = {};
        for (const name of Object.keys(argKinds)) {
            if (Object.prototype.hasOwnProperty.call(node.inputs, name)) {
                const input = this.descendInput(node.inputs[name]);
                if (input instanceof ConstantInput) constants[name] = input.constantValue;
                let source;
                switch (spec.raw ? 'raw' : argKinds[name]) {
                case 'number': source = input.asNumber(); break;
                case 'string': source = input.asString(); break;
                case 'boolean': source = input.asBoolean(); break;
                case 'color': source = input.asColor(); break;
                // raw: the very value the block function would get from the compatibility layer, which
                // passes asSafe() -- a constant that names a costume or sound stays a string.
                case 'raw': source = input.asSafe(); break;
                default: source = input.asUnknown();
                }
                inputs[name] = `(${source})`;
            } else if (Object.prototype.hasOwnProperty.call(node.fields, name)) {
                constants[name] = node.fields[name];
                inputs[name] = `"${sanitize(node.fields[name])}"`;
            } else {
                // A declared argument the block has no input for (an empty boolean slot, say).
                inputs[name] = argKinds[name] === 'number' ? '0' : (argKinds[name] === 'boolean' ? 'false' : '""');
            }
        }

        const captured = fn => {
            const saved = this.source;
            this.source = '';
            fn();
            const out = this.source;
            this.source = saved;
            return out;
        };
        const substack = name => {
            const index = name === 'SUBSTACK' ? 1 : +name.substring('SUBSTACK'.length);
            const stack = node.substacks[index];
            if (!stack || !stack.length) return '';
            const boundary = node.blockType === BlockType.LOOP;
            if (boundary) this.loopExits.push(null);
            const out = captured(() => this.descendStack(stack, new Frame(false)));
            if (boundary) this.loopExits.pop();
            return out;
        };
        const hoistLocal = () => {
            const name = this.localVariables.next();
            this.hoisted += `let ${name};\n`;
            return name;
        };

        let template = spec.js;
        if (typeof template === 'function') {
            const helper = {
                constant: name => constants[name],
                type: name => argKinds[name],
                local: hoistLocal,
                substack,
                yield: () => captured(() => this.yieldLoop())
            };
            template = String(template(Object.assign({}, inputs), helper));
        }

        // Constant folding for pure templates whose every placeholder is a constant argument.
        if (spec.pure && !asStatement) {
            const names = ExtensionCompile.placeholdersOf(template);
            const foldable = names.every(name => Object.prototype.hasOwnProperty.call(constants, name));
            if (foldable) {
                const folded = template.replace(ExtensionCompile.PLACEHOLDER, (m, name) => inputs[name]);
                try {
                    // eslint-disable-next-line no-new-func
                    const value = new Function(`return (${folded});`)();
                    if (typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean') {
                        return this.safeConstantInput(value);
                    }
                } catch (e) {
                    // Fall through to the runtime expression.
                }
            }
        }

        // An argument used more than once is evaluated once into a local, unless it is trivial.
        const uses = {};
        for (const name of ExtensionCompile.placeholdersOf(template)) {
            uses[name] = (uses[name] || 0) + 1;
        }
        const prelude = [];
        for (const name of Object.keys(uses)) {
            if (uses[name] < 2 || !Object.prototype.hasOwnProperty.call(inputs, name)) continue;
            if (/^\(?(?:-?\d+(?:\.\d+)?|"[^"\\]*"|[A-Za-z_$][\w$]*(?:\.[\w$]+)*|true|false)\)?$/.test(inputs[name])) continue;
            const local = hoistLocal();
            prelude.push(`${local} = ${inputs[name]}`);
            inputs[name] = local;
        }

        const instance = () => this.evaluateOnce(`runtime.extensionInstances["${sanitize(node.extensionId)}"]`);
        const expanded = template.replace(ExtensionCompile.PLACEHOLDER, (m, name) => {
            if (name === '$') return instance();
            if (ExtensionCompile.CONTEXT.has(name)) return name;
            if (name === 'YIELD') return captured(() => this.yieldLoop());
            if (/^SUBSTACK\d*$/.test(name)) return substack(name);
            if (Object.prototype.hasOwnProperty.call(inputs, name)) return inputs[name];
            throw new Error(`compile template of ${node.opcode} uses unknown placeholder $${name}`);
        });

        if (asStatement) {
            return prelude.length ? `${prelude.join(';\n')};\n${expanded}` : expanded;
        }
        const expression = prelude.length ? `(${prelude.join(', ')}, ${expanded})` : `(${expanded})`;
        switch (spec.returns) {
        case 'number': return new TypedInput(expression, TYPE_NUMBER_NAN);
        case 'string': return new TypedInput(expression, TYPE_STRING);
        case 'boolean': return new TypedInput(expression, TYPE_BOOLEAN);
        default: return new TypedInput(expression, TYPE_UNKNOWN);
        }
    }

    getScriptFactoryName () {
        return factoryNameVariablePool.next();
    }

    getScriptName (yields) {
        let name = yields ? generatorNameVariablePool.next() : functionNameVariablePool.next();
        if (this.isProcedure) {
            const simplifiedProcedureCode = this.script.procedureCode
                .replace(/%[\w]/g, '') // remove arguments
                .replace(/[^a-zA-Z0-9]/g, '_') // remove unsafe
                .substring(0, 20); // keep length reasonable
            name += `_${simplifiedProcedureCode}`;
        }
        return name;
    }

    /**
     * Generate the JS to pass into eval() based on the current state of the compiler.
     * @param {boolean} shared 是否生成各克隆体共用的同步入口。
     * @returns {string} JS to pass into eval()
     */
    createScriptFactory (shared = false) {
        let script = '';

        // Setup the factory
        script += `(function ${this.getScriptFactoryName()}(thread) { `;
        if (shared) script += 'return function (thread) { ';
        script += 'const target = thread.target; ';
        script += 'const runtime = target.runtime; ';
        if (!shared) script += 'const stage = runtime.getTargetForStage();\n';
        for (const varValue of Object.keys(this._setupVariables)) {
            const varName = this._setupVariables[varValue];
            script += `const ${varName} = ${varValue};\n`;
        }

        script += this.kernelSetup;

        // Generated script
        // An entry script analysed as never yielding is a plain function -- unless its source says "yield"
        // somewhere after all (even inside a string), in which case it stays a generator: `yield* x` in a
        // plain sloppy-mode function would parse as a multiplication instead of failing.
        if (!this.script.yields && !this.isProcedure && /\byield\b/.test(this.hoisted + this.source)) {
            this.script.yields = true;
        }
        if (!shared) {
            script += 'const $fn = ';
            if (this.script.yields && !this.repeatEntry) {
                script += `function* `;
            } else {
                script += `function `;
            }
            script += this.getScriptName(this.script.yields);
            script += ' (';
            if (this.script.arguments.length) {
                const args = [];
                for (let i = 0; i < this.script.arguments.length; i++) {
                    args.push(`p${i}`);
                }
                script += args.join(',');
            }
            script += ') {\n';
        }

        script += this.hoisted;
        if (this.catchesBranchUnwind) {
            /*
             * 这个函数里某段身体会抛哨兵：写在身体里的「返回」「停止这个脚本」说的是
             * 从**这个**函数返回，而闭包里的 return 只退得出闭包。接住它，按这里该有的
             * 语义收尾 —— 过程就返回那个值，脚本就结束。
             *
             * 只有真的用到了才套 try/catch，别的脚本一个字节的代价都没有。
             */
            script += 'try {\n';
            script += this.source;
            script += '} catch (e) {\n';
            script += 'if (!e || e.branchUnwind !== true) throw e;\n';
            script += this.isProcedure ? 'return e.value;\n' : 'retire(); return;\n';
            script += '}\n';
        } else {
            script += this.source;
        }

        // A later thread of the same script on the same target takes this function over instead of
        // running the factory again; see Thread.instantiate.
        if (shared) return script + '}; })';
        script += '};\n' + this.batchSetup + '$fn.rebind = t => { thread = t; };\nreturn $fn; })';

        return script;
    }

    bindBatch (kernel) {
        kernel.once = !this.repeatEntry;
        const name = '$kernels[' + (this.kernels.push(kernel) - 1) + ']';
        const slots = kernel.variables.map(v => this.referenceVariableSlot(v));
        this.batchSetup = `$fn.slots = ${name}.bind([${slots.join(',')}]);\nif ($fn.slots) $fn.batch = ${name};\n`;
        if (this.repeatEntry) this.batchSetup += '$fn.repeatEntry = true;\n';
    }

    /**
     * Compile this script.
     * @param {?function(string): void} [onSource] Called with the factory's source text before it is evaluated.
     *   Precompiled release (see release/compiled-program.js) keeps that text instead of the function.
     * @returns {Function} The factory function for the script.
     */
    compile (onSource = null) {
        this.kernelSetup = '';
        this.batchSetup = '';
        this.repeatEntry = false;
        this.kernels = onSource ? null : [];
        if (this.script.stack) {
            this.descendStack(this.script.stack, new Frame(false));
        }
        if (!this.repeatEntry) this.stopScript();
        if (this.kernels && !this.isProcedure && !this.script.yields &&
            this.target.runtime.compilerOptions.numericBackend !== 'off') {
            const numeric = require('./numeric-loop');
            const stack = JSGenerator.inlining ? numeric.expand(this.script.stack, this.ir.procedures) : this.script.stack;
            const kernel = numeric.batch(stack, this.target.runtime.compilerOptions.numericBackend, this.target.runtime.numericWorkers);
            if (kernel) this.bindBatch(kernel);
        }
        // 无让出、无工厂绑定的入口可以在所有克隆体之间共享，执行时传入线程。
        // 发布产物仍使用原工厂协议，避免改变离线编译文件的接口。
        const shared = !onSource && !this.batchSetup && !this.isProcedure && !this.script.yields && !this.script.arguments.length &&
            !Object.keys(this._setupVariables).length && !this.calledProcedures.size &&
            !/\b(?:stage|yield|arguments|this)\b/.test(this.hoisted + this.source);
        const factory = this.createScriptFactory(shared);
        if (onSource) onSource(factory);
        const fn = jsexecute.scopedEval(factory, this.kernels);
        if (shared) fn.direct = fn();
        // 只记录真正留在生成代码里的调用。已经内联的过程不用为每个克隆体再造一次闭包。
        fn.calls = Array.from(this.calledProcedures);
        fn.variableIds = Object.keys(this._setupVariables).every(value =>
            /^(?:numericSlot\()?(?:target|stage)\.variables\[/.test(value)) ? this.variableIds : null;

        if (this.debug) {
            log.info(`JS: ${this.target.getName()}: compiled ${this.script.procedureCode || 'script'}`, factory);
        }

        if (JSGenerator.testingApparatus) {
            JSGenerator.testingApparatus.report(this, factory);
        }

        return fn;
    }
}

// For extensions.
JSGenerator.unstable_exports = {
    TYPE_NUMBER,
    TYPE_STRING,
    TYPE_BOOLEAN,
    TYPE_UNKNOWN,
    TYPE_NUMBER_NAN,
    factoryNameVariablePool,
    functionNameVariablePool,
    generatorNameVariablePool,
    VariablePool,
    PEN_EXT,
    PEN_STATE,
    TypedInput,
    ConstantInput,
    VariableInput,
    Frame,
    sanitize
};

// Test hook used by automated snapshot testing.
JSGenerator.testingApparatus = null;

// Inline small, non-yielding, non-recursive procedures at their call sites.
JSGenerator.inlining = true;
// Largest procedure (in IR nodes) that will be inlined.
JSGenerator.INLINE_MAX_SIZE = 150;
// Total IR nodes that may be inlined into one script, to keep generated functions optimisable.
JSGenerator.INLINE_BUDGET = 2500;
// Nesting limit for inlining inside inlined bodies.
JSGenerator.INLINE_MAX_DEPTH = 4;
// Compile copies of procedures specialised on constant arguments when they are too big to inline.
JSGenerator.specialization = true;
// Most specialised copies kept per procedure; further constant signatures use the generic copy.
JSGenerator.SPECIALIZE_MAX_VARIANTS = 8;
// Honour the `compile` field extensions put on their blocks (compiler/extension-compile.js).
Object.defineProperty(JSGenerator, 'extensionCompile', {
    get: () => ExtensionCompile.enabled,
    set: value => {
        ExtensionCompile.enabled = Boolean(value);
    }
});

module.exports = JSGenerator;
