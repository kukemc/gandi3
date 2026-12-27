/**
 * Compile a closed set of arithmetic loops into a function with local scalars.
 * The working lists isolate writes until the whole loop has finished. A timer
 * interrupt, unsupported index or unusual binding returns to the regular loop
 * with all Scratch values still intact.
 */
const {isNumberSlot} = require('./numeric-variables');

const allowed = new Set([
    'constant', 'args.stringNumber', 'var.get', 'var.set', 'list.get', 'list.replace',
    'list.length', 'list.deleteAll', 'list.add', 'control.repeat', 'control.while',
    'control.if', 'procedures.call', 'op.add', 'op.subtract', 'op.multiply', 'op.divide',
    'op.abs', 'op.floor', 'op.ceiling', 'op.round', 'op.mod', 'op.ln', 'op.e^', 'op.sqrt',
    'op.atan', 'op.sin', 'op.cos', 'op.not', 'op.and', 'op.or', 'op.equals', 'op.greater', 'op.less',
    'motion.setXY', 'pen.setColor', 'pen.down', 'pen.up', 'pen.setParam'
]);

const analyze = (loop, procedures) => {
    const numericList = list => Array.isArray(list.value) && list.value.every(value => {
        if (typeof value === "number") return true;
        if (typeof value !== "string" || value === "") return false;
        const n = Number(value);
        return Number.isFinite(n) && n.toString() === value;
    });
    const vars = new Map();
    const lists = new Map();
    const calls = new Map();
    const visiting = new Set();
    let size = 0;
    let loops = 0;
    let pen = false;
    const visit = (node, parent) => {
        if (Array.isArray(node)) return node.every(child => visit(child, node));
        if (!node || typeof node !== 'object') return true;
        if (!allowed.has(node.kind) || ++size > 5000) return false;
        if (node.kind.startsWith('pen.') || node.kind === 'motion.setXY') {
            if (node.kind === 'pen.setParam' && (node.param.kind !== 'constant' ||
                node.param.value !== 'transparency')) return false;
            pen = true;
        }
        if (node.kind === 'control.repeat' || node.kind === 'control.while') loops++;
        if (node.kind === 'procedures.call') {
            const key = node.variant;
            const proc = procedures[key];
            if (visiting.has(key) || node.hasBranches || !proc || !proc.isWarp || !proc.stack) return false;
            if (!calls.has(key)) {
                calls.set(key, calls.size);
                visiting.add(key);
                if (!visit(proc.stack)) return false;
                visiting.delete(key);
            }
        }
        const v = node.variable || node.list;
        if (v) {
            if (v.isCloud) return false;
            const table = node.list ? lists : vars;
            if (!table.has(v.id)) table.set(v.id, {v, i: table.size, quotient: true});
            const d = table.get(v.id);
            if (node.list && numericList(v)) d.numericList = true;
            if (d.v.scope !== v.scope || d.v.numeric !== v.numeric) return false;
            if (node.kind === 'var.get') {
                if (parent.kind !== 'op.divide' || parent.left !== node) d.quotient = false;
            } else if (node.kind !== 'list.get' && node.kind !== 'list.length') {
                d.write = true;
                if (node.kind === 'list.deleteAll') d.clear = true;
                if (node.kind === 'list.add') d.append = true;
            }
        }
        for (const k of Object.keys(node)) {
            if (k !== 'list' && k !== 'variable' && !visit(node[k], node)) return false;
        }
        return true;
    };
    if (!visit(loop) || size < 50 || loops < 2 || vars.size > 256 || lists.size > 32) return null;
    if (!lists.size || (pen && [...lists.values()].some(d => d.write))) return null;
    if ([...lists.values()].some(d => d.append && !d.clear)) return null;
    return {vars, lists, calls, pen};
};

// A variable read after a guaranteed write does not need a live-in check.
// The first iteration may take either branch. Only assignments made on
// both paths remain guaranteed at the join. Loops may execute zero times.
const localReads = stack => {
    const local = new WeakSet();
    const walk = (node, defined) => {
        if (Array.isArray(node)) {
            for (const child of node) walk(child, defined);
        } else if (node && node.kind) {
            if (node.kind === 'control.if') {
                walk(node.condition, defined);
                const left = new Set(defined);
                const right = new Set(defined);
                walk(node.whenTrue, left);
                walk(node.whenFalse, right);
                for (const id of left) if (right.has(id)) defined.add(id);
            } else if (node.kind === 'control.repeat' || node.kind === 'control.while') {
                walk(node.times || node.condition, defined);
                walk(node.do, new Set(defined));
            } else {
                if (node.kind === 'var.get' && defined.has(node.variable.id)) local.add(node);
                for (const key of Object.keys(node)) walk(node[key], defined);
                if (node.kind === 'var.set') defined.add(node.variable.id);
            }
        }
    };
    walk(stack, new Set());
    return local;
};

// Compare the incoming value to the saved *input*, never to this loop's
// previous output. The same result can be committed by an upstream loop
// each frame. Its token is reusable until a write changes the list version.
const results = new WeakMap();
const same = (a, b) => {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
    return true;
};
const copy = (from, to) => {
    to.length = from.length;
    for (let i = 0; i < from.length; i++) to[i] = from[i];
};

class Loop {
    constructor (plan, storage, lists, body, target) {
        this.target = target;
        this.pen = plan.pen;
        this.commands = [];
        this.body = body;
        this.storage = storage;
        this.vars = Array.from(plan.vars.values());
        this.numbers = new Float64Array(storage.length);
        this.input = [];
        this.output = [];
        this.lists = Array.from(plan.lists.values(), d => ({
            ref: lists[d.i], write: d.write, numericList: d.numericList, before: [], work: {value: []}
        }));
        this.written = new Uint8Array(storage.length);
        this.needed = new Uint8Array(storage.length);
        this.valid = false;
    }

    // A list index can select a random item. The ordinary loop must consume
    // that random number exactly once, including when there is no cache hit.
    index (x) {
        if (x === 'random' || x === 'any') throw this;
        return x;
    }

    command (op, a = 0, b = 0) {
        if (this.commands.length >= 3000000 || typeof a !== 'number') throw this;
        this.commands.push(op, a, b);
    }

    // A changing numerator divided exclusively by infinities contributes
    // just its sign. A single finite divisor restores the exact value guard.
    divide (i, a, b) {
        if (b !== Infinity && b !== -Infinity) this.needed[i] = 1;
        return a / b;
    }

    run (args) {
        const target = this.target;
        const ext = target.runtime.ext_pen;
        if (this.pen && (!ext || !ext._canBatch || !ext._canBatch(target))) return false;
        let hit = this.valid && this.args.length === args.length &&
            this.args.every((value, index) => Object.is(value, args[index]));
        this.valid = false;
        let count = 0;
        for (const d of this.lists) {
            const a = d.ref.value;
            if (!Array.isArray(a)) return false;
            const version = d.ref.version;
            const last = results.get(d.ref);
            const token = last && last.version === version && last.array === a ? last.token : null;
            const known = token !== null && token === d.source;
            if (d.write) {
                count += a.length;
                if (count > 500000) return false;
                if (hit && !known && !same(a, d.before)) hit = false;
            } else if (hit && !known && (a !== d.work.value || version !== d.version)) hit = false;
            d.source = token;
        }
        for (const d of this.vars) {
            const i = d.i;
            const obj = this.storage[i];
            const value = d.v.numeric ? obj.v : obj.value;
            if (typeof value === 'object' || typeof value === 'function') return false;
            if (hit && !Object.is(value, this.input[i])) {
                if (this.needed[i] || (!d.write && !(d.quotient &&
                    Object.is((+value || 0) / Infinity, (+this.input[i] || 0) / Infinity)))) hit = false;
            }
            this.input[i] = value;
            if (d.v.numeric) this.numbers[i] = value;
        }
        if (!hit) {
            this.args = args;
            this.written.fill(0);
            this.needed.fill(0);
            this.commands.length = 0;
            for (const d of this.lists) {
                if (d.write) {
                    copy(d.ref.value, d.before);
                    copy(d.before, d.work.value);
                    // Generated list operations mark this private copy on write.
                    d.work._monitorUpToDate = true;
                    d.work.cleared = false;
                    d.token = {};
                } else {
                    if (d.numericList && d.work.source !== d.ref.value) {
                        d.work.value = d.ref.value.map(value => +value);
                        d.work.source = d.ref.value;
                    } else if (!d.numericList) {
                        d.work.value = d.ref.value;
                    }
                    d.version = d.ref.version;
                }
            }
            try {
                this.body(this, ...args);
            } catch (e) {
                if (e !== this) throw e;
                return false;
            }
        }
        this.valid = true;
        for (const d of this.vars) {
            const i = d.i;
            if (!this.written[i]) continue;
            if (d.v.numeric) this.storage[i].v = this.output[i];
            else this.storage[i].value = this.output[i];
        }
        for (const d of this.lists) {
            if (!d.write || d.work._monitorUpToDate) continue;
            if (d.work.cleared) d.ref.value = d.work.value.slice();
            else copy(d.work.value, d.ref.value);
            d.ref._monitorUpToDate = false;
            const version = d.ref.version;
            results.set(d.ref, {version, array: d.ref.value, token: d.token});
        }
        if (this.pen) ext._drawBatch(target, this.commands);
        return true;
    }
}

const compile = (gen, node) => {
    const plan = analyze(node, gen.ir.procedures);
    if (!plan) return null;
    const {vars, lists, calls} = plan;
    const Generator = gen.constructor;
    const {Frame, TypedInput, VariableInput, TYPE_NUMBER_NAN, TYPE_UNKNOWN} = Generator.unstable_exports;
    const ref = d => d.v.numeric && d.write ? 'numbers[' + d.i + ']' : 'v' + d.i;
    class LocalGenerator extends Generator {
        descendVariable (variable) {
            return new VariableInput(ref(vars.get(variable.id)), variable.numeric);
        }
        referenceVariable (variable) {
            return 'list' + lists.get(variable.id).i;
        }
        descendInput (input) {
            if (input.kind === 'var.get') {
                const d = vars.get(input.variable.id);
                const i = d.i;
                if (d.write && !this.local.has(input)) {
                    return new TypedInput('((written[' + i + '] || (needed[' + i + '] = 1)), ' + ref(d) + ')',
                        d.v.numeric ? TYPE_NUMBER_NAN : TYPE_UNKNOWN);
                }
            }
            if (input.kind === 'op.divide' && input.left.kind === 'var.get') {
                const d = vars.get(input.left.variable.id);
                if (d.quotient && !d.write) {
                    return new TypedInput('state.divide(' + d.i + ',' + this.descendInput(input.left).asNumber() +
                        ',' + this.descendInput(input.right).asNumber() + ')', TYPE_NUMBER_NAN);
                }
            }
            if (input.kind === 'list.get') {
                const idx = this.descendInput(input.index);
                const list = this.referenceVariable(input.list) + '.value';
                const info = lists.get(input.list.id);
                if (info?.numericList && idx.isAlwaysNumberOrNaN()) {
                    return new TypedInput(list + '[(' + idx.asNumber() + ' | 0) - 1] || 0', TYPE_NUMBER_NAN);
                }
                const value = idx.isAlwaysNumberOrNaN() ?
                    '(' + list + '[(' + idx.asNumber() + ' | 0) - 1] ?? "")' :
                    'listGet(' + list + ', state.index(' + idx.asUnknown() + '))';
                return new TypedInput(value, TYPE_UNKNOWN);
            }
            return super.descendInput(input);
        }
        descendStackedBlock (cmd) {
            switch (cmd.kind) {
            case 'pen.setColor':
                this.source += 'state.command(1,' + this.descendInput(cmd.color).asColor() + ');\n';
                return;
            case 'motion.setXY':
                this.descendedIntoModulo = false;
                this.source += 'state.command(2,' + this.descendInput(cmd.x).asNumber() + ',' +
                    this.descendInput(cmd.y).asNumber() + ');\n';
                if (this.descendedIntoModulo) this.source += 'state.command(6);\n';
                return;
            case 'pen.down':
                this.source += 'state.command(3);\n';
                return;
            case 'pen.up':
                this.source += 'state.command(4);\n';
                return;
            case 'pen.setParam':
                this.source += 'state.command(5,' + this.descendInput(cmd.value).asNumber() + ');\n';
                return;
            }
            if (cmd.kind === 'procedures.call') {
                const args = cmd.arguments.map(x => this.descendInput(x).asSafe());
                this.source += 'call' + calls.get(cmd.variant) + '(' + args.join(',') + ');\n';
                return;
            }
            if (cmd.kind === 'list.replace') {
                const index = this.descendInput(cmd.index);
                const key = index.isAlwaysNumberOrNaN() ? index.asUnknown() : 'state.index(' + index.asUnknown() + ')';
                this.source += 'listReplace(' + this.referenceVariable(cmd.list) + ',' + key + ',' +
                    this.descendInput(cmd.item).asSafe() + ');\n';
                return;
            }
            super.descendStackedBlock(cmd);
            if (cmd.kind === 'var.set') this.source += 'written[' + vars.get(cmd.variable.id).i + '] = 1;\n';
            if (cmd.kind === 'list.deleteAll') this.source += this.referenceVariable(cmd.list) + '.cleared = true;\n';
        }
        yieldStuckOrNotWarp () {
            this.source += 'if (isStuck()) throw state;\n';
        }
    }

    const emit = (script, stack) => {
        const local = new LocalGenerator(script, gen.ir, gen.target);
        local.kernels = null;
        local.local = localReads(stack);
        local.descendStack(stack, new Frame(false));
        return local.hoisted + local.source;
    };
    const params = s => s.arguments.map((_, i) => 'p' + i);
    const args = params(gen.script);
    const bindings = [];
    const outputs = [];
    let body = 'const {written, needed, numbers} = state;\n';
    for (const {i} of lists.values()) body += 'const list' + i + ' = state.lists[' + i + '].work;\n';
    for (const d of vars.values()) {
        const {v, i, write} = d;
        bindings.push(v.numeric ? gen.referenceVariableSlot(v) : gen.referenceVariable(v));
        if (!v.numeric || !write) body += 'let v' + i + ' = state.input[' + i + '];\n';
        if (write) outputs.push('state.output[' + i + '] = ' + ref(d) + ';');
    }
    for (const [key, i] of calls) {
        const proc = gen.ir.procedures[key];
        body += 'function call' + i + '(' + params(proc).join(',') + ') {\n' + emit(proc, proc.stack) + '}\n';
    }
    body += emit(gen.script, [node]) + outputs.join('\n');
    const bind = (target, storage, arrays, fn) => {
        for (const {v, i} of vars.values()) {
            if (v.numeric ? !isNumberSlot(storage[i]) : storage[i]._slot) return null;
        }
        return new Loop(plan, storage, arrays, fn, target);
    };
    const index = gen.kernels.push(bind) - 1;
    const name = gen.localVariables.next();
    const refs = Array.from(lists.values(), d => gen.referenceVariable(d.v));
    gen.kernelSetup += 'const ' + name + ' = $kernels[' + index + '](target,[' + bindings.join(',') + '],[' +
        refs.join(',') + '], function (state' + args.map(p => ',' + p).join('') + ') {\n' + body + '\n});\n';
    return name + ' && ' + name + '.run([' + args.join(',') + '])';
};

module.exports = {compile};
