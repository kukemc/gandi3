/** DSL 自己的语言服务。只读 schema / PageDoc，不启用 JS/TS worker，不把诊断建议当文本补丁。 */
import type {editor, languages, IRange, IMarkdownString} from 'monaco-editor';
import {parse, tokenizer} from 'acorn';
import {displayOpcode, namespaceRoots, type BlockTable} from '@/dsl/blocks';
import type {BlockSpec, Schema} from '@/dsl/compiler';
import {callbackLayout, callbackParamName, dynamicShape, hatLayout, hatParamDefault, isHatParamInput} from '@/dsl/dynamic';
import {parseDsl, type Call, type Declaration} from '@/dsl/parser';
import {compileSegment} from '@/dsl/segments';
import type {CheckSource} from '@/dsl/selfcheck';
import {originalTargets} from '@/dsl/vmPage';
import {getLocale, t} from '@/i18n';
import {engine, targetById} from '@/vm/engine';
import {toast} from '@/ui/toast';
import {docOfModel, type DocSegment, type PageDoc, type SegmentDiagnostic} from './pageDoc';
import {sourceOf} from './source';
import {blockCommentFix} from './commentFix';
import {listValuePreview} from './listPreview';

type Monaco = typeof import('monaco-editor');
let codeCompletions: languages.CompletionItemProvider | null = null;
export const codeCompletionItems = (model: editor.ITextModel, position: import('monaco-editor').Position): languages.CompletionList | null =>
    codeCompletions?.provideCompletionItems(model, position,
        {triggerKind: 0}, {isCancellationRequested: false, onCancellationRequested: () => ({dispose() {}})}) as languages.CompletionList | null;
export const completionOpcode = (item: languages.CompletionItem): string | null => completionBlocks.get(item)?.opcode ?? null;
interface Parameter {name: string; label: string; value: string; callback?: boolean}
export interface DslSignature {name: string; opcode: string; label: string; parameters: Parameter[]; spec?: BlockSpec}
interface Lexeme {start: number; end: number; text: string; kind: string}
export interface CallContext {name: string; start: number; open: number; argument: number; argumentStart: number; field?: string}
const IDENTIFIER = /^[$_\p{ID_Start}][$_\p{ID_Continue}]*$/u;
const validIdentifier = (name: string): boolean => {
    if (!IDENTIFIER.test(name) || name === '_') return false;
    try { parse(`const ${name} = 0`, {ecmaVersion: 2022}); return true; } catch { return false; }
};
const signatureCache = new WeakMap<Schema, DslSignature[]>();
const registered = new WeakSet<object>();
const DECLARE_COMMAND = 'gandi-dsl.declareDiagnostic';
const REPLACE_COMMAND = 'gandi-dsl.replaceDiagnostic';
const EXTENSION_COMMAND = 'gandi-dsl.installDiagnosticExtension';
const completionBlocks = new WeakMap<languages.CompletionItem, DslSignature>();
const previewMarkdown = async (signature: DslSignature): Promise<IMarkdownString> => {
    const {blockPreview} = await import('./blockPreview');
    const image = blockPreview(signature.opcode);
    const description = markdown(schemaText(signature));
    return image ? {...description, value: `${description.value}\n\n![Block](${image})`} : description;
};

/** Acorn 只做词法扫描：未闭合的最后一个 token 可以忽略，字符串 / 注释中的逗号不计参数。 */
const lex = (text: string, comments: Lexeme[] = []): Lexeme[] => {
    const result: Lexeme[] = [];
    // DSL 的 @ 装饰器不是 JS token；跳过这一字符，仍保持原始偏移。
    let base = 0;
    const options = {ecmaVersion: 2022 as const, onComment: (_block: boolean, _value: string, start: number, end: number) => {
        comments.push({start: base + start, end: base + end, text: text.slice(base + start, base + end), kind: 'comment'});
    }};
    let current = tokenizer(text, options);
    while (base <= text.length) {
        try {
            const token = current.getToken();
            if (token.type.label === 'eof') break;
            result.push({start: base + token.start, end: base + token.end,
                text: text.slice(base + token.start, base + token.end), kind: token.type.label});
        } catch (error) {
            const at = base + Number((error as {pos?: number}).pos ?? text.length);
            if (text[at] !== '@') {
                if (text.startsWith('/*', at)) comments.push({start: at, end: text.length, text: text.slice(at), kind: 'comment'});
                else if (/^["'`]/.test(text.slice(at))) result.push({start: at, end: text.length, text: text.slice(at), kind: 'unfinished-string'});
                break;
            }
            base = at + 1;
            current = tokenizer(text.slice(base), options);
        }
    }
    return result;
};

const calleeBefore = (tokens: Lexeme[], index: number): {name: string; start: number} | null => {
    let begin = index;
    while (begin >= 0) {
        const token = tokens[begin];
        if (token.text === ']' && begin >= 2 && tokens[begin - 1].kind === 'string' && tokens[begin - 2].text === '[') begin -= 3;
        else if (IDENTIFIER.test(token.text)) begin--;
        else return null;
        if (begin >= 0 && tokens[begin].text === '.') { begin--; continue; }
        if (begin >= 0 && (IDENTIFIER.test(tokens[begin].text) || tokens[begin].text === ']') && tokens[begin + 1]?.text === '[') continue;
        break;
    }
    const parts = tokens.slice(begin + 1, index + 1);
    return parts.length ? {name: parts.map(part => part.kind === 'string' ? normalizeString(part.text) : part.text).join(''),
        start: parts[0].start} : null;
};
const normalizeString = (text: string): string => {
    try { return JSON.stringify((tokenizer(text, {ecmaVersion: 2022}).getToken() as unknown as {value: unknown}).value); } catch { return text; }
};

/** 最内层调用及真实参数序号；named argument 用字段名，不拿对象内逗号冒充位置参数。 */
export const callContext = (text: string, offset = text.length): CallContext | null => {
    const tokens = lex(text.slice(0, offset));
    const stack: Array<{char: string; call?: CallContext; named?: boolean}> = [];
    for (let index = 0; index < tokens.length; index++) {
        const token = tokens[index];
        if (['string', 'template', 'regexp'].includes(token.kind)) continue;
        const top = stack[stack.length - 1];
        if (token.text === '(') {
            const callee = calleeBefore(tokens, index - 1);
            stack.push({char: '(', ...(callee ? {call: {...callee, open: token.start, argument: 0, argumentStart: token.end}} : {})});
        } else if (token.text === '[' || token.text === '{' || token.kind === '${') {
            stack.push({char: token.text === '[' ? '[' : '{', named: token.text === '{' && !!top?.call &&
                tokens[index - 1]?.text === '('});
        } else if (token.text === ')' || token.text === ']' || token.text === '}') {
            const expected = token.text === ')' ? '(' : token.text === ']' ? '[' : '{';
            if (top?.char === expected) {
                stack.pop();
                if (top.named) {
                    const parent = stack[stack.length - 1]?.call;
                    if (parent) parent.field = undefined;
                }
            }
        } else if (token.text === ',' && top?.call) {
            top.call.argument++;
            top.call.argumentStart = token.end;
        } else if (token.text === ':' && top?.named) {
            const parent = stack[stack.length - 2]?.call;
            if (parent) parent.field = tokens[index - 1]?.kind === 'string' ?
                String(JSON.parse(normalizeString(tokens[index - 1].text))) : tokens[index - 1]?.text;
        } else if (token.text === ',' && top?.named) {
            const parent = stack[stack.length - 2]?.call;
            if (parent) parent.field = undefined;
        }
    }
    for (let index = stack.length - 1; index >= 0; index--) if (stack[index].call) return stack[index].call!;
    return null;
};

/** 参数次序与 compiler.structureCall / help 的 hat、callback、compact 规则一致。 */
export const schemaSignatures = (schema: Schema): DslSignature[] => {
    const cached = signatureCache.get(schema);
    if (cached) return cached;
    const signatures: DslSignature[] = [];
    for (const [opcode, spec] of Object.entries(schema)) {
        if (spec.shape === 'shadow' || opcode.startsWith('procedures_') || opcode.startsWith('argument_')) continue;
        const named = !!spec.extension;
        // Portable extension calls expose real slots, never localized arrow aliases or compact groups.
        const slots = named ? dynamicShape(opcode, spec, [], undefined,
            spec.variadic?.map(group => Math.max(group.min, group.start ?? 0)))?.spec ?? spec : spec;
        const hat = named ? null : hatLayout(spec);
        const callback = named ? null : callbackLayout(spec);
        const fixed = named ? [...new Set([...(slots.parameters ?? []), ...Object.keys(slots.fields), ...Object.keys(slots.inputs)])] :
            hat?.fixed ?? callback?.fixed ?? spec.parameters ?? [...Object.keys(spec.fields), ...Object.keys(spec.inputs)];
        const parameters: Parameter[] = fixed.map(name => {
            const input = slots.inputs[name];
            const field = slots.fields[name];
            const type = name === 'LIST' ? 'list' : field?.variableType ?? input?.type ?? 'menu';
            const value = named && isHatParamInput(input) ? JSON.stringify(hatParamDefault(opcode, name, slots)) :
                named && input?.binder && input.shadowOpcode ? `${displayOpcode(input.shadowOpcode, schema[input.shadowOpcode]?.category)}()` :
                input?.type === 'stack' ? '() => {\n\t\n}' : input?.type === 'boolean' ? 'false' :
                input?.defaultValue !== undefined ? JSON.stringify(input.defaultValue) :
                    field?.options?.length ? JSON.stringify(field.options[0]) :
                        input?.type === 'number' || input?.shadowOpcode?.startsWith('math_') ? '0' : '_';
            return {name, label: `${name}: ${type}`, value};
        });
        for (const group of named ? [] : spec.variadic ?? []) {
            if (!group.compact || group.slots[0]?.hatParam) continue;
            const name = group.slots.map(slot => slot.name).join('/');
            parameters.push({name, label: `${name}: [${group.slots.map(slot => slot.type).join(', ')}]`, value: '[]'});
        }
        if (spec.shape === 'hat' || callback) {
            const names = hat ? [...hat.statics.map(name => hatParamDefault(opcode, name, spec)),
                ...hat.groups.flatMap(index => {
                    const group = spec.variadic![index];
                    return Array.from({length: Math.max(group.min, group.start)}, (_, unit) =>
                        String(group.slots[0].defaults?.[unit] ?? `arg${unit + 1}`));
                })] : callback ? callback.slots.map(name => callbackParamName(opcode, name, spec)) : [];
            const body = callback?.kind === 'lambda' ? '_' : '{\n\t\n}';
            parameters.push({name: callback?.body ?? 'body', label: `(${names.join(', ')}) => ${callback?.kind === 'lambda' ? 'value' : 'void'}`,
                value: `(${names.join(', ')}) => ${body}`, callback: true});
        }
        const name = opcode.startsWith('event_when') ? `when.${opcode.slice(10)}` : displayOpcode(opcode, spec.category);
        const label = named ? `${name}({ ${parameters.filter(parameter => !parameter.callback).map(parameter => parameter.label).join(', ')} }${
            parameters.some(parameter => parameter.callback) ? ', () => void' : ''})` :
            `${name}(${parameters.map(parameter => parameter.label).join(', ')})`;
        signatures.push({name, opcode, spec, parameters, label});
    }
    // parser.ts 的固定语法糖；仍从同一 schema 签名取参数，不引入 JS 服务。
    for (const [name, opcode] of Object.entries({repeat: 'control_repeat', repeatUntil: 'control_repeat_until',
        wait: 'control_wait', waitUntil: 'control_wait_until', stop: 'control_stop', random: 'operator_random'})) {
        const original = signatures.find(item => item.opcode === opcode);
        if (original) signatures.push({...original, name, label: `${name}(${original.parameters.map(item => item.label).join(', ')})`});
    }
    signatureCache.set(schema, signatures);
    return signatures;
};

const arrayOf = (value: unknown): unknown[] => {
    try { const parsed: unknown = typeof value === 'string' ? JSON.parse(value) : value; return Array.isArray(parsed) ? parsed : []; }
    catch { return []; }
};
export const procedureSignatures = (blocks: BlockTable): DslSignature[] => {
    const found = new Map<string, DslSignature>();
    for (const block of Object.values(blocks)) {
        if (block.opcode !== 'procedures_prototype' || typeof block.mutation?.proccode !== 'string') continue;
        const code = block.mutation.proccode;
        const names = arrayOf(block.mutation.argumentnames);
        const types = [...code.matchAll(/%([snbcp])/g)].map(match => match[1]);
        const parameters = types.map((type, index) => ({name: String(names[index] ?? `arg${index + 1}`),
            label: `${String(names[index] ?? `arg${index + 1}`)}: ${type === 'b' ? 'boolean' : type === 'c' ? 'stack' : type === 'n' ? 'number' : 'string'}`,
            value: type === 'b' ? 'false' : type === 'c' ? '() => {\n\t\n}' : type === 'n' ? '0' : '""'}));
        const name = `call[${JSON.stringify(code)}]`;
        found.set(name, {name, opcode: 'procedures_call', parameters, label: `${name}(${parameters.map(item => item.label).join(', ')})`});
    }
    return [...found.values()];
};

/** 只接编译器给的单声明白名单；不执行任意建议，显式作用域不能被另一选项覆盖。 */
export const declarationFix = (diagnostic: Pick<SegmentDiagnostic, 'code' | 'fix'>, scope?: 'sprite' | 'stage'): string | null => {
    if (diagnostic.code !== 'E_UNKNOWN_VAR' || !diagnostic.fix) return null;
    const match = /(?:^|declare it: |declare it in this scope: )(const [$_\p{ID_Start}][$_\p{ID_Continue}]* = (?:(?:sprite|stage)\.(?:variable\("(?:[^"\\]|\\.)*", 0|list\("(?:[^"\\]|\\.)*", \[\])|broadcast\("(?:[^"\\]|\\.)*")\);)$/u.exec(diagnostic.fix);
    if (!match) return null;
    const parsed = parseDsl(match[1]);
    const declaration = parsed.declarations[0];
    if (parsed.diagnostics.length || parsed.scripts.length || parsed.declarations.length !== 1 ||
        !validIdentifier(declaration.identifier) || declaration.identifier !== declaration.name) return null;
    const declaredScope = declaration.type === 'broadcast' ? 'stage' : declaration.scope;
    if (scope && scope !== declaredScope &&
        (declaration.type === 'broadcast' || diagnostic.fix.includes('declare it in this scope: '))) return null;
    return scope && scope !== declaredScope ? match[1].replace(/ = (sprite|stage)\./, ` = ${scope}.`) : match[1];
};

const markdown = (value: string): IMarkdownString => ({value: value.replace(/[\\`*_{}\[\]<>()!#|]/g, '\\$&'),
    isTrusted: false, supportHtml: false});
const schemaText = (signature: DslSignature): string => {
    const text = signature.spec?.text;
    return (getLocale().startsWith('zh') ? text?.zh ?? text?.en : text?.en ?? text?.zh) ?? signature.opcode;
};
const signatureOf = (signatures: DslSignature[], name: string): DslSignature | undefined => signatures.find(signature =>
    signature.name === name || (signature.spec && displayOpcode(signature.opcode, signature.spec.category) === name));
const contextOf = (doc: PageDoc): {source: CheckSource; signatures: DslSignature[]} | null => {
    const source = sourceOf(doc.targetId, doc.pageId);
    if (!source) return null;
    const signatures = [...schemaSignatures(source.schema ?? {}), ...procedureSignatures(source.compile?.procedureBlocks ?? source.blocks)];
    for (const entity of entitiesOf(doc, source)) {
        if (entity.type !== 'list' || !validIdentifier(entity.insert)) continue;
        for (const [method, opcode, names] of [
            ['push', 'data_addtolist', ['ITEM']], ['insert', 'data_insertatlist', ['INDEX', 'ITEM']],
            ['remove', 'data_deleteoflist', ['INDEX']], ['clear', 'data_deletealloflist', []],
            ['includes', 'data_listcontainsitem', ['ITEM']], ['indexOf', 'data_itemnumoflist', ['ITEM']]
        ] as Array<[string, string, string[]]>) {
            const spec = source.schema?.[opcode];
            if (!spec) continue;
            const name = `${entity.insert}.${method}`;
            const parameters = names.map(slot => ({name: slot, label: `${slot}: ${slot === 'INDEX' ? 'number (1-based)' : 'string'}`,
                value: slot === 'INDEX' ? '1' : '""'}));
            signatures.push({name, opcode, spec, parameters, label: `${name}(${parameters.map(item => item.label).join(', ')})`});
        }
    }
    return {source, signatures};
};
const declarationsOf = (doc: PageDoc): Declaration[] => doc.segments.filter(segment => segment.kind === 'decl')
    .flatMap(segment => parseDsl(doc.textOf(segment)).declarations);
const currentDiagnostic = (doc: PageDoc, segment: DocSegment): boolean => !segment.conflict && !doc.lockedReason(segment) &&
    (segment.failed !== undefined ? doc.textOf(segment) === segment.failed : doc.textOf(segment) === segment.text);
const rangeAt = (model: editor.ITextModel, start: number, end: number): IRange => {
    const a = model.getPositionAt(start), b = model.getPositionAt(end);
    return {startLineNumber: a.lineNumber, startColumn: a.column, endLineNumber: b.lineNumber, endColumn: b.column};
};

interface Entity {label: string; insert: string; fieldInsert: string; type: 'variable' | 'list' | 'broadcast'; detail: string; declaration?: string}
const entitiesOf = (doc: PageDoc, source: CheckSource): Entity[] => {
    const declarations = declarationsOf(doc);
    const result: Entity[] = [];
    const taken = new Set([...namespaceRoots(source.schema ?? {}), ...declarations.map(item => item.identifier)]);
    for (const scope of ['stage', 'sprite'] as const) {
        for (const variable of source.context?.[scope] ?? []) {
            const type = variable.type === 'list' ? 'list' : variable.type === 'broadcast_msg' ? 'broadcast' : 'variable';
            const alias = declarations.find(item => item.name === variable.name && item.type === type &&
                (type === 'broadcast' || item.scope === scope));
            const same = [...(source.context?.stage ?? []), ...(source.context?.sprite ?? [])].filter(item => item.name === variable.name);
            let insert = alias?.identifier;
            let declaration: string | undefined;
            if (!insert && type !== 'broadcast' && validIdentifier(variable.name) &&
                !taken.has(variable.name) && same.length === 1) insert = variable.name;
            if (!insert && type === 'broadcast') {
                const base = validIdentifier(variable.name) ? variable.name : 'message';
                insert = base;
                for (let index = 2; taken.has(insert); index++) insert = `${base}${index}`;
                declaration = `const ${insert} = broadcast(${JSON.stringify(variable.name)});`;
                taken.add(insert);
            }
            if (!insert) insert = `data.${type === 'list' ? 'listcontents' : 'variable'}(${JSON.stringify(`@${scope === 'sprite' ? 'self' : 'stage'}/${variable.name}`)})`;
            result.push({label: alias?.identifier ?? variable.name, insert, type, declaration,
                fieldInsert: alias?.identifier ?? (type === 'broadcast' ? insert : JSON.stringify(`@${scope === 'sprite' ? 'self' : 'stage'}/${variable.name}`)),
                detail: `${scope} · ${type} · ${variable.name}`});
        }
    }
    return result;
};

/** 菜单资源只读当前目标及它所属场景；不拿全项目其它场景的资源充数。 */
const menuValues = (doc: PageDoc, schema: Schema, signature: DslSignature, parameter?: Parameter): string[] => {
    if (!parameter || !signature.spec) return [];
    const spec = signature.spec;
    const input = spec.inputs[parameter.name];
    const shadow = input?.shadowOpcode;
    const shadowSpec = shadow ? schema[shadow] : undefined;
    const values = [...(spec.fields[parameter.name]?.options ?? []),
        ...Object.values(shadowSpec?.fields ?? {}).flatMap(field => field.variableType ? [] : field.options ?? [])];
    const target = targetById(doc.targetId);
    if (!target) return values;
    const runtime = engine.vm.runtime;
    const stage = runtime.getStageForTarget?.(target) ?? runtime.getTargetForStage();
    const menu = shadow ?? signature.opcode;
    const names = (items: Array<{name: string}>): string[] => items.map(item => item.name);
    if (['looks_costume', 'looks_costumeinfo_menu'].includes(menu) && /COSTUME/.test(parameter.name)) values.push(...names(target.getCostumes?.() ?? []));
    if ((menu === 'looks_backdrops' || signature.opcode === 'event_whenbackdropswitchesto') && /BACKDROP/.test(parameter.name)) values.push(...names(stage?.getCostumes?.() ?? []));
    if (['sound_sounds_menu', 'sound_soundsorall_menu'].includes(menu)) values.push(...names(target.getSounds?.() ?? []));
    if (['control_create_clone_of_menu', 'event_touchingobjectmenu', 'motion_glideto_menu', 'motion_goto_menu',
        'motion_pointtowards_menu', 'sensing_distancetomenu', 'sensing_of_object_menu', 'sensing_touchingobjectmenu'].includes(menu)) {
        for (const other of originalTargets(engine.vm)) {
            if (other.isStage || other.id === target.id) continue;
            const otherStage = runtime.getStageForTarget?.(other) ?? runtime.getTargetForStage();
            if (otherStage === stage) values.push(String(other.getName()));
        }
    }
    return [...new Set(values)];
};

const snippet = (signature: DslSignature): string => {
    const escape = (value: string): string => value.replace(/[\\$}]/g, '\\$&');
    const values = signature.parameters.map((parameter, index) => `\${${index + 1}:${escape(parameter.value)}}`);
    if (signature.spec?.extension) {
        const fields: string[] = [], callbacks: string[] = [];
        signature.parameters.forEach((parameter, index) => {
            if (parameter.callback) callbacks.push(values[index]);
            else fields.push(`${escape(IDENTIFIER.test(parameter.name) ? parameter.name : JSON.stringify(parameter.name))}: ${values[index]}`);
        });
        return `${escape(signature.name)}({ ${fields.join(', ')} }${callbacks.length ? `, ${callbacks.join(', ')}` : ''})`;
    }
    return `${escape(signature.name)}(${values.join(', ')})`;
};
const noActions = (): languages.CodeActionList => ({actions: [], dispose() { /* 无会话资源 */ }});

interface DiagnosticReplacement {start: number; end: number; text: string}
const distance = (a: string, b: string): number => {
    let row = Array.from({length: b.length + 1}, (_, index) => index);
    for (let i = 0; i < a.length; i++) {
        const next = [i + 1];
        for (let j = 0; j < b.length; j++) next.push(Math.min(next[j] + 1, row[j + 1] + 1,
            row[j] + (a[i] === b[j] ? 0 : 1)));
        row = next;
    }
    return row[b.length];
};
/** A diagnostic is only a location/code hint. Reproduce it against today's source/schema before deriving a patch. */
const diagnosticPlan = (doc: PageDoc, segment: DocSegment, diagnostic: SegmentDiagnostic):
    {replacements: DiagnosticReplacement[]; extensionSource?: string} => {
    const empty = {replacements: []};
    const source = sourceOf(doc.targetId, doc.pageId);
    if (!source || !currentDiagnostic(doc, segment)) return empty;
    const text = doc.textOf(segment);
    const schema = source.schema ?? {};
    const compile = (value: string) => compileSegment(value, {base: source.blocks, baseComments: source.comments ?? {},
        topId: segment.topId, declarations: declarationsOf(doc).map(item =>
            `const ${item.identifier} = ${item.type === 'broadcast' ? 'broadcast' : `${item.scope}.${item.type}`}(${JSON.stringify(item.name)}${item.type === 'broadcast' ? '' : item.type === 'list' ? ', []' : ', 0'});`).join('\n'),
        schema, ...source.compile});
    const reproduced = compile(text).diagnostics.find(item => item.code === diagnostic.code &&
        item.line === diagnostic.line && item.column === diagnostic.column);
    if (!reproduced) return empty;
    const parsed = parseDsl(text, {schema});
    if (parsed.diagnostics.length) return empty;
    const calls: Call[] = [];
    const pending: unknown[] = [...parsed.scripts];
    while (pending.length) {
        const item = pending.pop();
        if (!item || typeof item !== 'object') continue;
        if (Array.isArray(item)) { pending.push(...item); continue; }
        const record = item as Record<string, unknown>;
        if (typeof record.opcode === 'string' && typeof record.line === 'number') calls.push(item as Call);
        pending.push(...Object.values(record).filter(value => value && typeof value === 'object'));
    }
    const tokens = lex(text);
    const replacements: DiagnosticReplacement[] = [];
    const add = (start: number, end: number, replacement: string): void => {
        if (start < 0 || end <= start || end > text.length || text.slice(start, end) === replacement) return;
        // Conservatively require the complete segment to compile; never trade one error for another.
        if (compile(text.slice(0, start) + replacement + text.slice(end)).ok) replacements.push({start, end, text: replacement});
    };
    const call = calls.find(item => item.line === diagnostic.line && item.column === diagnostic.column);
    if (diagnostic.code === 'E_UNKNOWN_BLOCK' && call) {
        const open = tokens.findIndex(token => token.text === '(' && token.start >= (call.start ?? text.length));
        const callee = open >= 0 ? calleeBefore(tokens, open - 1) : null;
        if (!callee || callee.start !== call.start) return empty;
        const names = [...new Set(schemaSignatures(schema).map(item => item.name))];
        const prefix = callee.name.slice(0, callee.name.lastIndexOf('.') + 1);
        const near = names.filter(name => name.startsWith(prefix)).map(name => ({name, score: distance(callee.name, name)}))
            .filter(item => item.score > 0 && item.score <= 2).sort((a, b) => a.score - b.score);
        if (near.length && (near.length === 1 || near[0].score < near[1].score)) add(callee.start, tokens[open].start, near[0].name);
        return {replacements, ...(reproduced.fix?.startsWith('the extension "') ? {extensionSource: text} : {})};
    }
    if (diagnostic.code !== 'E_BAD_OPTION' && diagnostic.code !== 'E_AMBIGUOUS_VAR') return empty;
    // Exact positional argument spans are supplied by the parser. Named/variadic/sugar references remain manual.
    for (const owner of calls) {
        const signature = schemaSignatures(schema).find(item => item.opcode === owner.opcode);
        if (!signature || !owner.argumentSpans || signature.spec?.variadic?.length) continue;
        if (diagnostic.code === 'E_BAD_OPTION' && owner !== call) continue;
        owner.argumentSpans.forEach((span, index) => {
            const parameter = signature.parameters[index];
            if (!parameter || parameter.callback) return;
            const literal = tokens.find(token => token.start === span.start && token.end === span.end && token.kind === 'string');
            if (!literal) return;
            const field = signature.spec?.fields[parameter.name];
            const shadow = signature.spec?.inputs[parameter.name]?.shadowOpcode;
            const shadowFields = shadow ? schema[shadow]?.fields : undefined;
            const value = String(JSON.parse(normalizeString(literal.text)));
            if (diagnostic.code === 'E_BAD_OPTION') {
                const name = /^Invalid ([^;]+); choose /.exec(reproduced.message)?.[1];
                if (name !== parameter.name && !shadowFields?.[name ?? '']) return;
                const options = field ? (field.dynamicOptions ? source.compile?.dynamicOptions?.[owner.opcode]?.[parameter.name] : field.options) :
                    Object.entries(shadowFields ?? {}).flatMap(([key, spec]) => spec.dynamicOptions ? source.compile?.dynamicOptions?.[shadow!]?.[key] ?? [] : spec.options ?? []);
                for (const option of options ?? []) add(span.start, span.end, JSON.stringify(option));
            } else {
                const at = text.slice(0, span.start).split('\n');
                const atLiteral = at.length === diagnostic.line && at[at.length - 1].length + 1 === diagnostic.column;
                if (!atLiteral && owner !== call) return;
                const kind = parameter.name === 'LIST' ? 'list' : field?.variableType;
                if (kind !== 'variable' && kind !== 'list') return;
                for (const scope of ['sprite', 'stage'] as const) if (source.context?.[scope]?.filter(item => item.name === value &&
                    (item.type === 'list' ? 'list' : 'variable') === kind).length === 1) {
                    add(span.start, span.end, JSON.stringify(`@${scope === 'sprite' ? 'self' : 'stage'}/${value}`));
                }
            }
        });
    }
    return {replacements};
};

/** 只调用 PageDoc 的安全格式化；有错误 / 冲突时整次返回空，不用旧 canon 覆盖用户草稿。 */
export const safeFormatEdits = (doc: PageDoc, within?: IRange): languages.TextEdit[] => {
    if (doc.broken || doc.segments.some(segment => ['error', 'conflict'].includes(doc.stateOf(segment)))) return [];
    const edits = doc.formatEdits(within);
    if (doc.segments.some(segment => ['error', 'conflict', 'dirty'].includes(doc.stateOf(segment)))) return [];
    return edits;
};

const mapped = (doc: PageDoc): Array<{segment: DocSegment; id: string; range: IRange}> => {
    const result: Array<{segment: DocSegment; id: string; range: IRange}> = [];
    for (const segment of doc.segments) {
        // map 相对上次同步文本，草稿变过后不能拿旧映射去认另一条语句。
        const range = doc.rangeOf(segment);
        if (!range || doc.textOf(segment) !== segment.text || segment.conflict) continue;
        const base = doc.model.getOffsetAt({lineNumber: range.startLineNumber, column: range.startColumn});
        for (const entry of [...segment.map].sort((a, b) => a.start - b.start || b.end - a.end)) if (entry.kind === 'statement' && entry.start >= 0 && entry.end <= segment.text.length) {
            result.push({segment, id: entry.id, range: rangeAt(doc.model, base + entry.start, base + entry.end)});
        }
    }
    return result;
};

/** 被 registerDsl 调用一次。所有 provider 按请求的 model 找文档；普通文件和已销毁文档一律无结果。 */
export const registerDslServices = (monaco: Monaco, language: string): void => {
    if (registered.has(monaco)) return;
    registered.add(monaco);
    monaco.editor.registerCommand(DECLARE_COMMAND, (_accessor, model: editor.ITextModel, version: number,
        key: string, diagnostic: SegmentDiagnostic, scope?: 'sprite' | 'stage') => {
        const doc = docOfModel(model);
        const segment = doc?.segmentOf(key);
        const statement = scope === undefined || scope === 'sprite' || scope === 'stage' ? declarationFix(diagnostic, scope) : null;
        if (!doc || !segment || model.isDisposed() || model.getVersionId() !== version || !currentDiagnostic(doc, segment) ||
            !segment.diagnostics?.includes(diagnostic) || !statement || !doc.declare(statement)) {
            toast.info(t('此修复暂不可用；请在积木视图中创建变量，或重新检查诊断'));
        }
    });
    const guarded = (model: editor.ITextModel, version: number, key: string, diagnostic: SegmentDiagnostic):
        {doc: PageDoc; segment: DocSegment} | null => {
        const doc = docOfModel(model), segment = doc?.segmentOf(key);
        return doc && segment && doc.isEditable && !doc.broken && !model.isDisposed() && model.getVersionId() === version &&
            currentDiagnostic(doc, segment) && segment.diagnostics?.includes(diagnostic) ? {doc, segment} : null;
    };
    monaco.editor.registerCommand(REPLACE_COMMAND, (_accessor, model: editor.ITextModel, version: number,
        key: string, diagnostic: SegmentDiagnostic, replacement: DiagnosticReplacement) => {
        const current = guarded(model, version, key, diagnostic);
        if (!current) return;
        const plan = diagnosticPlan(current.doc, current.segment, diagnostic);
        const proven = plan.replacements.find(item => item.start === replacement.start && item.end === replacement.end && item.text === replacement.text);
        const range = current.doc.rangeOf(current.segment);
        if (!proven || !range) return;
        const base = model.getOffsetAt({lineNumber: range.startLineNumber, column: range.startColumn});
        model.pushStackElement();
        model.pushEditOperations(null, [{range: rangeAt(model, base + proven.start, base + proven.end), text: proven.text}], () => null);
        model.pushStackElement();
    });
    monaco.editor.registerCommand(EXTENSION_COMMAND, async (_accessor, model: editor.ITextModel, version: number,
        key: string, diagnostic: SegmentDiagnostic) => {
        const current = guarded(model, version, key, diagnostic);
        if (!current) return;
        const source = diagnosticPlan(current.doc, current.segment, diagnostic).extensionSource;
        if (!source) return;
        const [{installExtensionsForDsl}, {createOperation}] = await Promise.all([
            import('@/dsl/runtimeSchema'), import('@/agent/operation')]);
        const operation = createOperation();
        const check = (): void => {
            operation.check();
            if (!guarded(model, version, key, diagnostic)) throw new Error('diagnostic-source-changed');
        };
        try {
            check();
            const result = await installExtensionsForDsl(source, {...operation, check});
            if (result.notFound.length || result.needsDataStructures?.length) toast.info(t('请打开扩展库，手动查找并确认所需扩展'));
        } catch {
            toast.info(t('扩展安装未完成；请重新检查诊断或打开扩展库'));
        } finally { operation.dispose(); }
    });
    monaco.languages.registerCompletionItemProvider(language, codeCompletions = {
        triggerCharacters: ['.', '[', '"', "'", '(' , ','],
        async resolveCompletionItem(item, token) {
            const signature = completionBlocks.get(item);
            if (!signature || token.isCancellationRequested) return item;
            const documentation = await previewMarkdown(signature);
            return token.isCancellationRequested ? item : {...item, documentation};
        },
        provideCompletionItems(model, position) {
            const doc = docOfModel(model);
            if (!doc || doc.broken) return {suggestions: []};
            const context = contextOf(doc);
            if (!context) return {suggestions: []};
            const text = model.getValue();
            const offset = model.getOffsetAt(position);
            const call = callContext(text, offset);
            const signature = call && signatureOf(context.signatures, call.name);
            const parameter = signature && (call?.field ? signature.parameters.find(item => item.name === call.field) : signature.parameters[call!.argument]);
            const word = model.getWordUntilPosition(position);
            const line = model.getLineContent(position.lineNumber);
            const before = line.slice(0, position.column - 1);
            const wordRange: IRange = {startLineNumber: position.lineNumber, endLineNumber: position.lineNumber,
                startColumn: word.startColumn, endColumn: word.endColumn};
            const suggestions: languages.CompletionItem[] = [];
            const activeSegment = doc.segmentAt(position);
            if (activeSegment && (doc.lockedReason(activeSegment) || activeSegment.conflict)) return {suggestions: []};
            // 字符串补全替换整个字面量（包括已自动闭合的引号），正确转义资源名称。
            const comments: Lexeme[] = [];
            const tokens = lex(text, comments);
            if (comments.some(item => offset > item.start && offset <= item.end)) return {suggestions: []};
            const quoted = tokens.find(item => ['string', 'template', 'unfinished-string'].includes(item.kind) &&
                offset > item.start && (offset < item.end || (item.kind === 'unfinished-string' && offset === item.end)));
            if (quoted?.kind === 'template') return {suggestions: []};
            const computed = quoted && /(?:call|ext)\[\s*$/.exec(line.slice(0, model.getPositionAt(quoted.start).column - 1));
            if (computed) {
                const range = {...wordRange, startColumn: computed.index + 1, endColumn: position.column};
                let end = position.column - 1;
                if (quoted) end = model.getPositionAt(quoted.end).column - 1;
                if (line[end] === ']') end++;
                range.endColumn = end + 1;
                for (const item of context.signatures.filter(item => item.name.startsWith(computed[0].startsWith('call') ? 'call[' : 'ext['))) {
                    const suggestion: languages.CompletionItem = {label: item.name, kind: monaco.languages.CompletionItemKind.Function, range,
                        detail: item.label, insertText: snippet(item), insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet};
                    completionBlocks.set(suggestion, item);
                    suggestions.push(suggestion);
                }
                return {suggestions};
            }
            if (signature && parameter) {
                const range = quoted ? rangeAt(model, quoted.start, quoted.end) : wordRange;
                for (const value of menuValues(doc, context.source.schema ?? {}, signature, parameter)) {
                    suggestions.push({label: value, kind: monaco.languages.CompletionItemKind.Value, range,
                        insertText: JSON.stringify(value), detail: parameter.label});
                }
            }
            if (quoted) return {suggestions};
            const prefix = /(?:[\p{L}_$][\p{L}\p{N}_$]*\.)*[\p{L}\p{N}_$]*$/u.exec(before)?.[0] ?? '';
            const callRange = {...wordRange, startColumn: position.column - prefix.length};
            const member = prefix.includes('.');
            for (const item of context.signatures) {
                if (member && !item.name.startsWith(prefix.slice(0, prefix.lastIndexOf('.') + 1))) continue;
                const suggestion: languages.CompletionItem = {label: item.name, kind: monaco.languages.CompletionItemKind.Function, range: callRange,
                    detail: item.label, documentation: markdown(schemaText(item)),
                    filterText: [item.name, schemaText(item), item.spec?.variant?.label, item.spec?.variant?.text].filter(Boolean).join(' '),
                    insertText: snippet(item), insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet};
                completionBlocks.set(suggestion, item);
                suggestions.push(suggestion);
            }
            if (!member) for (const entity of entitiesOf(doc, context.source)) {
                // 声明区只读，补全不能偷偷新增一段声明。只列已可用的实体，缺少的走明确的快速修复。
                if (entity.declaration) continue;
                const field = parameter && signature?.spec?.fields[parameter.name];
                const wanted = parameter?.name === 'LIST' ? 'list' : field?.variableType;
                if (wanted && entity.type !== wanted && !(wanted === 'broadcast_msg' && entity.type === 'broadcast')) continue;
                suggestions.push({label: entity.label, kind: monaco.languages.CompletionItemKind.Variable, range: wordRange,
                    insertText: wanted ? entity.fieldInsert : entity.insert, detail: entity.detail});
            }
            return {suggestions};
        }
    });
    monaco.languages.registerSignatureHelpProvider(language, {
        signatureHelpTriggerCharacters: ['(', ','], signatureHelpRetriggerCharacters: [')'],
        provideSignatureHelp(model, position) {
            const doc = docOfModel(model);
            if (!doc) return null;
            const context = contextOf(doc);
            const call = callContext(model.getValue(), model.getOffsetAt(position));
            const signature = context && call && signatureOf(context.signatures, call.name);
            if (!signature || !call) return null;
            const active = call.field ? signature.parameters.findIndex(item => item.name === call.field) :
                signature.spec?.extension && call.argument > 0 ? signature.parameters.findIndex(item => item.callback) : call.argument;
            return {value: {signatures: [{label: signature.label, documentation: markdown(schemaText(signature)),
                parameters: signature.parameters.map(parameter => ({label: parameter.label}))}], activeSignature: 0,
            activeParameter: Math.max(0, Math.min(active, signature.parameters.length - 1))}, dispose() { /* 无会话资源 */ }};
        }
    });
    monaco.languages.registerHoverProvider(language, {
        async provideHover(model, position, token) {
            const doc = docOfModel(model);
            if (!doc) return null;
            const contents: IMarkdownString[] = [];
            const point = {startLineNumber: position.lineNumber, endLineNumber: position.lineNumber,
                startColumn: position.column, endColumn: position.column};
            for (const {segment, diagnostic} of doc.diagnosticsAt(point)) if (currentDiagnostic(doc, segment)) {
                contents.push(markdown(diagnostic.detail || diagnostic.message));
                if (diagnostic.fix) contents.push(markdown(diagnostic.fix));
            }
            const context = contextOf(doc);
            if (!context) return contents.length ? {contents} : null;
            const offset = model.getOffsetAt(position);
            const comments: Lexeme[] = [];
            const tokens = lex(model.getValue(), comments);
            if (comments.some(item => offset >= item.start && offset <= item.end)) return contents.length ? {contents} : null;
            const literal = tokens.find(item => ['string', 'template', 'unfinished-string'].includes(item.kind) && offset > item.start && offset < item.end);
            for (let index = 1; index < tokens.length; index++) {
                if (tokens[index].text !== '(') continue;
                const callee = calleeBefore(tokens, index - 1);
                if (!callee || offset < callee.start || offset > tokens[index].start) continue;
                const signature = signatureOf(context.signatures, callee.name);
                if (signature && !token.isCancellationRequested) contents.push(markdown(signature.label), await previewMarkdown(signature));
                break;
            }
            const word = model.getWordAtPosition(position)?.word;
            if (!literal) for (const entity of entitiesOf(doc, context.source)) if (entity.label === word && !entity.declaration) {
                contents.push(markdown(entity.detail));
                if (entity.type === 'list') {
                    const declaration = declarationsOf(doc).find(item => item.identifier === word && item.type === 'list');
                    const scope: 'stage' | 'sprite' = declaration?.scope === 'stage' ||
                        (!declaration && entity.detail.startsWith('stage ·')) ? 'stage' : 'sprite';
                    const variable = context.source.context?.[scope]?.find(item => item.type === 'list' &&
                        item.name === (declaration?.name ?? entity.label));
                    const preview = variable && listValuePreview(variable);
                    if (preview) {
                        contents.push(markdown(t('列表共 {n} 项；预览前 {shown} 项', {n: preview.count, shown: Math.min(8, preview.count)})),
                            markdown(preview.sample));
                    }
                }
            }
            return contents.length ? {contents} : null;
        }
    });
    monaco.languages.registerCodeActionProvider(language, {
        provideCodeActions(model, range) {
            const doc = docOfModel(model);
            if (!doc) return noActions();
            const actions: languages.CodeAction[] = [];
            for (const {segment, diagnostic, line, column} of doc.diagnosticsAt(range)) {
                if (!currentDiagnostic(doc, segment)) continue;
                if (diagnostic.code === 'W_COMMENT_DROPPED' && !doc.lockedReason(segment)) {
                    const offset = model.getOffsetAt({lineNumber: line, column});
                    const fix = blockCommentFix(model.getValue(), offset);
                    if (fix) {
                        actions.push({title: t('改成积木注释 /** */'), kind: 'quickfix', edit: {edits: [{
                            resource: model.uri, versionId: model.getVersionId(),
                            textEdit: {range: rangeAt(model, fix.start, fix.end), text: fix.text}
                        }]}});
                        continue;
                    }
                }
                if (doc.isEditable && !doc.broken && ['E_UNKNOWN_BLOCK', 'E_BAD_OPTION', 'E_AMBIGUOUS_VAR'].includes(diagnostic.code)) {
                    const plan = diagnosticPlan(doc, segment, diagnostic);
                    for (const replacement of plan.replacements) actions.push({title: t('替换为：{value}', {value: replacement.text}), kind: 'quickfix',
                        command: {id: REPLACE_COMMAND, title: t('替换诊断位置'),
                            arguments: [model, model.getVersionId(), segment.key, diagnostic, replacement]}});
                    if (plan.extensionSource) actions.push({title: t('查找并确认安装所需扩展'), kind: 'quickfix',
                        command: {id: EXTENSION_COMMAND, title: t('安装所需扩展'),
                            arguments: [model, model.getVersionId(), segment.key, diagnostic]}});
                    if (plan.replacements.length || plan.extensionSource) continue;
                }
                if (!diagnostic.fix) continue;
                const statement = declarationFix(diagnostic);
                const globalStatement = declarationFix(diagnostic, 'stage');
                if (statement && globalStatement && globalStatement !== statement) {
                    actions.push({title: t('创建声明：{statement}', {statement: globalStatement}), kind: 'quickfix',
                        command: {id: DECLARE_COMMAND, title: t('创建声明'),
                            arguments: [model, model.getVersionId(), segment.key, diagnostic, 'stage']}});
                }
                actions.push(statement ? {title: t('创建声明：{statement}', {statement}), kind: 'quickfix',
                    command: {id: DECLARE_COMMAND, title: t('创建声明'), arguments: [model, model.getVersionId(), segment.key, diagnostic]}} :
                    {title: t('修复建议：{fix}', {fix: diagnostic.fix}), kind: 'quickfix',
                        disabled: t('此建议需要手动处理，不会自动替换代码')});
            }
            return {actions, dispose() { /* 无会话资源 */ }};
        }
    }, {providedCodeActionKinds: ['quickfix']});
    monaco.languages.registerDocumentFormattingEditProvider(language, {
        provideDocumentFormattingEdits(model) { const doc = docOfModel(model); return doc ? safeFormatEdits(doc) : []; }
    });
    monaco.languages.registerDocumentRangeFormattingEditProvider(language, {
        provideDocumentRangeFormattingEdits(model, range) { const doc = docOfModel(model); return doc ? safeFormatEdits(doc, range) : []; }
    });
    monaco.languages.registerDocumentSymbolProvider(language, {
        provideDocumentSymbols(model) {
            const doc = docOfModel(model);
            if (!doc) return [];
            const symbols: languages.DocumentSymbol[] = [];
            const frames = new Map<string, languages.DocumentSymbol>();
            const scripts = new Map<string, languages.DocumentSymbol>();
            for (const segment of doc.segments) {
                const range = doc.rangeOf(segment);
                if (!range || segment.gone) continue;
                const name = doc.textOf(segment).split('\n').find(line => line.trim() && !line.trim().startsWith('@'))?.trim() ?? segment.kind;
                const symbol: languages.DocumentSymbol = {name: name.slice(0, 160), detail: doc.stateOf(segment), tags: [],
                    kind: segment.kind === 'frame' ? monaco.languages.SymbolKind.Namespace : segment.kind === 'decl' ?
                        monaco.languages.SymbolKind.Variable : monaco.languages.SymbolKind.Function,
                    range, selectionRange: {...range, endLineNumber: range.startLineNumber,
                        endColumn: model.getLineMaxColumn(range.startLineNumber)}, children: []};
                const parent = segment.frameId ? frames.get(segment.frameId) : null;
                if (parent) parent.children!.push(symbol); else symbols.push(symbol);
                if (segment.kind === 'frame' && segment.topId) frames.set(segment.topId, symbol);
                if (segment.kind === 'script') scripts.set(segment.key, symbol);
            }
            const contains = (outer: IRange, inner: IRange): boolean =>
                (outer.startLineNumber < inner.startLineNumber || (outer.startLineNumber === inner.startLineNumber && outer.startColumn <= inner.startColumn)) &&
                (outer.endLineNumber > inner.endLineNumber || (outer.endLineNumber === inner.endLineNumber && outer.endColumn >= inner.endColumn));
            const stack: languages.DocumentSymbol[] = [];
            let key = '';
            for (const item of mapped(doc)) {
                const root = scripts.get(item.segment.key);
                if (!root || item.id === item.segment.topId) continue;
                if (key !== item.segment.key) { stack.length = 0; key = item.segment.key; }
                while (stack.length && !contains(stack[stack.length - 1].range, item.range)) stack.pop();
                const line = model.getValueInRange(item.range).split('\n')[0].trim();
                const symbol: languages.DocumentSymbol = {name: line.slice(0, 160) || item.id, detail: item.id, tags: [],
                    kind: monaco.languages.SymbolKind.Function, range: item.range,
                    selectionRange: {...item.range, endLineNumber: item.range.startLineNumber,
                        endColumn: Math.min(model.getLineMaxColumn(item.range.startLineNumber),
                            item.range.startLineNumber === item.range.endLineNumber ? item.range.endColumn : Number.MAX_SAFE_INTEGER)}, children: []};
                (stack[stack.length - 1] ?? root).children!.push(symbol);
                stack.push(symbol);
            }
            return symbols;
        }
    });
    monaco.languages.registerFoldingRangeProvider(language, {
        provideFoldingRanges(model) {
            const doc = docOfModel(model);
            if (!doc) return [];
            const ranges = [...doc.segments.map(segment => ({range: doc.rangeOf(segment), declaration: segment.kind === 'decl'})),
                ...mapped(doc).map(item => ({range: item.range, declaration: false}))];
            const unique = new Set<string>();
            return ranges.flatMap(({range, declaration}) => {
                if (!range || range.endLineNumber <= range.startLineNumber) return [];
                const key = `${range.startLineNumber}:${range.endLineNumber}`;
                if (unique.has(key)) return [];
                unique.add(key);
                return [{start: range.startLineNumber, end: range.endLineNumber,
                    ...(declaration ? {kind: monaco.languages.FoldingRangeKind.Region} : {})}];
            });
        }
    });
};
