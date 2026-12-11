/**
 * @fileoverview 边沿 hat 的「纯条件」函数。
 *
 * 「当计时器 > 10」「当碰到 X」「当 ⟨⟩ 时」这类边沿 hat 每帧要对每个 (角色, 脚本) 求一次条件。原来的做法是
 * 每帧给每一对建一条线程、跑一步生成器，条件不成立就当场退休，下一轮调度再把它从线程表里压掉 —— 为了一个
 * 布尔值走一遍完整的线程生命周期。两千个克隆体各挂一顶这种帽子，每帧就是两千条短命线程。
 *
 * 这里把编译器已经产出的条件 IR 再编成一个普通函数（不是生成器、不建线程）：运行时在线程外调用它，
 * 条件成立、边沿触发了才建线程（见 Runtime._startEdgeHats）。生成的表达式和编译产物里 hat.edge 那一句
 * 求值用的是同一个 JSGenerator.descendInput，所以求出来是同一个值、同样的副作用、同样的次数。
 *
 * 条件里有任何离不开真线程的东西 —— 会让出（返回 promise 的积木、带返回值的自制积木在 hat 里一律先让出一帧）、
 * 读过程表、停线程 —— 就不给函数，那个脚本照旧走建线程的老路。
 */
const JSGenerator = require('./jsgen');
const jsexecute = require('./jsexecute');

/**
 * 这几顶内置 hat 的积木函数本身是同步的（读计时器 / 响度、问渲染器碰没碰到、读视频状态），
 * 只是没有登记成 sync，编译产物里给它们留了「万一返回 promise」的生成器退路。条件函数里不能有退路，
 * 所以只要积木函数还是原装的那个（没被扩展换掉），就按同步编。
 * @type {Set<string>}
 */
const SYNC_HAT_PRIMITIVES = new Set([
    'event_whengreaterthan',
    'event_whentouchingobject',
    'looks_whenvideoended'
]);
const SYNC_SPEC = Object.freeze({sync: true, pure: false, raw: false, returns: null, js: null, args: {}});

/**
 * 生成的代码里出现这些，说明条件离不开一条真线程：交回老路。
 * @type {RegExp}
 */
const NEEDS_THREAD = /\byield\b|\bretire\b|thread\.procedures|thread\.timer|branchUnwind|startHats|waitThreads|thread\.loopBody/;

let factoryCounter = 0;

/**
 * 条件里每一块走兼容层的积木都得能放心交给一条借来的探针线程：内置的、或者扩展声明了 pure / 给了模板的。
 * 别的扩展积木可能读 util.thread、把它存下来，那就照旧走真线程。
 * @param {*} value IR 的一部分。
 * @param {Set<string>} core 可以放心的内置 opcode。
 * @returns {boolean} 都可以放心。
 */
const probeSafe = (value, core) => {
    if (Array.isArray(value)) return value.every(v => probeSafe(v, core));
    if (value === null || typeof value !== 'object') return true;
    if (value.kind === 'compat') {
        const spec = value.compile;
        const builtIn = core.has(value.opcode) || /^(event|control|looks|motion|sensing|operator|data|sound|pen)_/.test(value.opcode);
        if (!builtIn && !(spec && (spec.pure || spec.js))) return false;
    }
    for (const key of Object.keys(value)) {
        if (key === 'compile') continue;
        if (!probeSafe(value[key], core)) return false;
    }
    return true;
};

/**
 * 给一段编译好的脚本造条件函数的工厂。
 * @param {object} ir 这段脚本的 IR（IntermediateRepresentation）。
 * @param {Target} target 编译时的角色。
 * @returns {?Function} 工厂 `(thread) => fn`，fn() 返回条件的布尔值；不是边沿 hat 或条件离不开线程时为 null。
 *     fn.rebind(t) 改它读的线程，和编译产物的工厂同一个约定。
 */
const build = (ir, target) => {
    const entry = ir && ir.entry;
    if (!entry || !entry.executableHat || !entry.stack || entry.stack.length === 0) return null;
    const node = entry.stack[0];
    if (!node || node.kind !== 'hat.edge') return null;
    const runtime = target.runtime;
    let condition = node.condition;
    if (condition && condition.kind === 'compat' && !condition.compile && SYNC_HAT_PRIMITIVES.has(condition.opcode) &&
        runtime._corePrimitives && runtime._primitives[condition.opcode] === runtime._corePrimitives[condition.opcode]) {
        condition = Object.assign({}, condition, {compile: SYNC_SPEC});
    }
    if (!probeSafe(condition, SYNC_HAT_PRIMITIVES)) return null;
    let source;
    try {
        const gen = new JSGenerator(entry, ir, target);
        // 和编译产物里求 hat 条件时一样：带返回值的自制积木在 hat 里会先让出，于是这里会被判成「离不开线程」
        gen.isInHat = true;
        gen.pushFrame(new JSGenerator.unstable_exports.Frame(false));
        const expression = gen.descendInput(condition).asBoolean();
        const body = `${gen.hoisted}return ${expression};\n`;
        if (NEEDS_THREAD.test(body)) return null;
        let setup = '';
        for (const value of Object.keys(gen._setupVariables)) {
            setup += `const ${gen._setupVariables[value]} = ${value};\n`;
        }
        source = `(function edgePredicateFactory${factoryCounter++}(thread) { ` +
            'const target = thread.target; const runtime = target.runtime; const stage = runtime.getTargetForStage();\n' +
            `${setup}const $fn = function edgePredicate () {\n${body}};\n` +
            '$fn.rebind = t => { thread = t; };\nreturn $fn; })';
    } catch (e) {
        return null;
    }
    try {
        return jsexecute.scopedEval(source);
    } catch (e) {
        return null;
    }
};

module.exports = {build, SYNC_HAT_PRIMITIVES};
