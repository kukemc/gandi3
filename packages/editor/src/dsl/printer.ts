import {argumentKind, displayOpcode, isLazyArgument, inferShadow, literalShadow, namespaceRoots, qualifiedRoots, scriptOrder, typedKindOf, type BlockTable, type CommentTable, type FrameTable, type VmBlock, type VmInput} from './blocks';
import type {BlockSpec, Schema, VariadicGroup, VariadicSlot} from './compiler';
import coreSchema from './core-schema.json';
import {callbackLayout, callbackParamName, dynamicShape, firstDynamic, hatLayout, hatParamDefault, mutationMatches, slotName,
    isActorGroup, isShaderVector, variadicOf} from './dynamic';
import {addedVariantParameters, blockInfoOf, methodNameOf, variantDefault, sameVariant, sameVariantSignature, specFromBlockInfo, variantSpec} from './dynamicVariants';
import {displaySceneMenuValue, isSceneMenuOpcode, type SceneMenus} from './menuRefs';
import {parse} from 'acorn';
import {readProcedureLayout} from './procedureLayout';
import {encodeComment} from './comments';
import {dict, DslTooDeepError, PRINT_MAX_DEPTH, PRINT_MAX_TREE_DEPTH, safeSchema} from './safe';
import {extensionIdsInSchema, extensionOfOpcode} from './extensionIds';
import {moreDataTypesIds} from './sugar/moreDataTypes';
import {createMdtPrinter} from './sugar/moreDataTypesPrint';
import {SUGAR_NAMESPACES} from './sugar/moreDataTypesSyntax';

export interface PrintVariable {id: string; name: string; type: '' | 'list' | 'broadcast_msg'; value: unknown}
export interface PrintContext {stage?: PrintVariable[]; sprite?: PrintVariable[]}

export interface PrintOptions {
    /**
     * 'js'：控制、运算、赋值写成 JavaScript 语句（if / while / for、+ - * /、&& || !、x = e、L.push(v)……），
     * 其余积木仍是 `分类.名字(...)`；'blocks'：全部写成 `分类.名字(...)` 调用。两种写法编回来是同一份积木。
     */
    style?: 'js' | 'blocks';
    /** 代码模式：扩展的真实参数槽全部具名打印（含回调、hat 参数和可变槽），避免语言改变参数排列含义。 */
    namedExtensions?: boolean;
    // 读取用：列表声明超过 maxItems 项或 maxBytes 字符时，初始值写成「N items」块注释占位的空数组而不展开
    foldLists?: {maxItems: number; maxBytes: number};
    /** 场景表：gandiScene 的场景菜单按名字打印（不传则原样打印 id） */
    sceneMenus?: SceneMenus;
    /**
     * 高级数据结构的 JS 糖（默认开）。false：全部写块式。缺扩展页的只读预览用它关掉糖：页上同时有装了的和没装的扩展积木时，
     * 一半糖一半块式读起来前后不一致。
     */
    sugar?: boolean;
    /** false：不写位置（脚本的 @at、代码框的 @at / @size）。代码模式用：位置是积木视图的事，文本里不显示。默认写 */
    positions?: boolean;
    /** true：每段脚本前写 `@id("顶层积木 id")`。带着它编回去，脚本按 id 认回原积木，不靠位置和先后猜。默认不写 */
    anchors?: boolean;
    /**
     * 变量 / 列表 / 广播的 id → 文本里用的标识符。单独重印一段脚本时把整页那一次打印定下来的名字传进来，
     * 这一段里的名字才和整页里的一样（`_variable2` 这种编号是按整页的遍历顺序排的）。
     */
    identifiers?: Record<string, string>;
    /** 只打印这几段脚本（顶层积木 id）；不套代码框、不出游离注释，坐标是绝对的 */
    only?: string[];
    /**
     * 已经被占用的名字（整页那次打印里，排在这段脚本前面的 hat 用掉的形参名：PrintResult.aliases 的前 aliasesBefore 个）。
     * hat 的形参名一旦用过，这一页后面的变量和 hat 都要让开；单独重印一段时带上它，写法才和整页里一样。
     */
    reservedNames?: string[];
    /**
     * 这个角色能调用到的自制积木（原型所在的积木表，通常是整个角色的 + 别的角色的全局积木）。只用来查返回类型：
     * 布尔槽里放着「返回布尔值的调用」不用包 `Boolean(...)`。不传就只认这一页里的定义。
     */
    procedures?: BlockTable;
}

/** 打印出来的一段：声明区、一段脚本、一个代码框（里面的脚本另有各自的段）、一条游离注释 */
export interface PrintedSegment {
    kind: 'decl' | 'script' | 'frame' | 'note';
    /** script：顶层积木 id；frame：代码框 id；note：注释 id；decl：null */
    topId: string | null;
    /** script 在代码框里时，那个框的 id */
    frameId?: string;
    /** 在整份文本里的范围 [start, end)。脚本的范围含它前面的 @at / @id 这些标记和积木注释 */
    start: number;
    end: number;
    /** script：打印到这一段之前，已经有多少个 hat 形参名被占用（见 PrintOptions.reservedNames） */
    aliasesBefore?: number;
    /** 这一段有积木写不出来（schema 里没有 / 被两处引用）：文本里对应的位置是 `_`，这一段不能写回 */
    problems?: {missing: string[]; shared: string[]; tooDeep?: boolean};
}

/** 打印器自己知道的源码映射：文本里 [start, end) 这条语句是哪块积木（语句级；表达式级的由编译器出，见 segments.ts） */
export interface PrintedStatement {id: string; start: number; end: number}

export interface PrintResult {
    text: string;
    segments: PrintedSegment[];
    statements: PrintedStatement[];
    /** 这次打印用到的变量 / 列表 / 广播：id → 标识符（传给下一次单段打印的 identifiers） */
    identifiers: Record<string, string>;
    /** 声明区的每一行 */
    declarations: Array<{id: string; identifier: string; text: string}>;
    /** 这次打印里 hat 用掉的形参名，按先后（见 PrintOptions.reservedNames） */
    aliases: string[];
    /** 打印不了的积木（整份的汇总；有的话这份文本不能原样写回） */
    missing: Array<{opcode: string; extension: string; count: number}>;
    shared: string[];
}
/** 默认的打印风格 */
export const DEFAULT_PRINT_STYLE: 'js' | 'blocks' = 'js';

/** 打印好的一段表达式：文字、优先级（用来决定要不要括号）、是不是「语法上的字符串」（影响 + 的读法） */
interface Printed {text: string; prec: number; str?: boolean; negated?: string; chain?: boolean}

/**
 * 有积木没法写成 DSL：schema 里没有它（扩展没装、积木库不认识），或者积木表本身坏了（同一块被两处引用）。
 *
 * 不打印成兜底写法：DSL 只写 schema 里有的积木，打印出来却编不回去的文字，比报错更糟 —— 再写回作品时会悄悄
 * 丢掉参数。调用方把 `missing` 告诉用户（弹窗）或 AI（工具返回），缺扩展时先装上、重新取 schema 再打印。
 */
export class DslPrintError extends Error {
    readonly code = 'E_UNKNOWN_BLOCK';
    constructor(
        /** 不认识的积木：操作码、扩展 id（操作码前缀）、出现几次 */
        readonly missing: Array<{opcode: string; extension: string; count: number}>,
        /** 被两处引用的积木 id（积木表坏了） */
        readonly shared: string[] = []
    ) {
        super([
            missing.length ? `Blocks not in the schema (install the extension first): ${missing.map(item =>
                `${item.opcode}${item.count > 1 ? ` ×${item.count}` : ''}`).join(', ')}` : '',
            shared.length ? `Blocks referenced from more than one place: ${shared.join(', ')}` : ''
        ].filter(Boolean).join('; '));
        this.name = 'DslPrintError';
    }
}

const scalar = (value: unknown): string => Object.is(value, -0) ? '-0' : JSON.stringify(value) ?? 'null';

/*
 * 打印时顺手记「哪一段文本是哪块积木」：在语句、脚本、代码框、声明区的两头夹上看不见的记号，整份拼完再一次扫掉、换成范围。
 * 这样不用改打印器里几十处字符串拼接。记号是三个 Unicode 非字符（U+FDD0 一段里的），每次打印从这一页的文字里没出现过的
 * 码点里现挑，所以不会和作品里的文字撞上。只有要范围的那次打印（track）才夹，普通的 printDsl 一个记号都不出。
 */
/** U+FDD0–U+FDEF：Unicode 保留的非字符，正常文字里不会有（用码点拼出来，源文件里不放这些看不见的字符） */
const NONCHARACTERS = new RegExp(`[${String.fromCharCode(0xfdd0)}-${String.fromCharCode(0xfdef)}]`);
const pickMarks = (texts: Iterable<unknown>): {open: string; split: string; close: string} | null => {
    const seen = new Set<number>();
    for (const item of texts) {
        if (typeof item !== 'string' || !NONCHARACTERS.test(item)) continue;
        for (let index = 0; index < item.length; index++) {
            const code = item.charCodeAt(index);
            if (code >= 0xfdd0 && code <= 0xfdef) seen.add(code);
        }
    }
    const free: string[] = [];
    for (let code = 0xfdd0; code <= 0xfdef && free.length < 3; code++) if (!seen.has(code)) free.push(String.fromCharCode(code));
    return free.length === 3 ? {open: free[0], split: free[1], close: free[2]} : null;
};
/** 扫掉记号：返回干净的文本，和每个记号对应的范围（按记号的序号） */
const stripMarks = (marked: string, marks: {open: string; split: string; close: string}):
    {text: string; ranges: Array<{mark: number; start: number; end: number}>} => {
    const ranges: Array<{mark: number; start: number; end: number}> = [];
    const open: Array<{mark: number; start: number}> = [];
    const pieces: string[] = [];
    let length = 0;
    let from = 0;
    const flush = (to: number): void => {
        if (to > from) { pieces.push(marked.slice(from, to)); length += to - from; }
    };
    for (let index = 0; index < marked.length; index++) {
        const char = marked[index];
        if (char === marks.open) {
            flush(index);
            const end = marked.indexOf(marks.split, index + 1);
            open.push({mark: parseInt(marked.slice(index + 1, end), 36), start: length});
            index = end;
            from = end + 1;
        } else if (char === marks.close) {
            flush(index);
            const item = open.pop();
            if (item) ranges.push({...item, end: length});
            from = index + 1;
        }
    }
    flush(marked.length);
    return {text: pieces.join(''), ranges};
};
/** Remove arithmetic noise in layout coordinates without quantizing intentional fractions. */
const coordinate = (value: number): string => {
    if (!Number.isFinite(value)) return scalar(value);
    const tolerance = 2 * Number.EPSILON * Math.max(1, Math.abs(value));
    for (let digits = 1; digits <= 15; digits++) {
        const candidate = Number(value.toPrecision(digits));
        if (Math.abs(candidate - value) <= tolerance) return scalar(candidate);
    }
    return scalar(value);
};
/** 写明了写法的数字：JSON 数字的样子（不含 Infinity、NaN、前后空格、`1.`、`.5`） */
const NUMBER_SOURCE = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
const parseMenus = (value: unknown): Array<unknown[] | null> => {
    // Missing menus cannot decode to arrays; avoid throwing for String(undefined).
    if (value === undefined || value === null) return [];
    try { const result = JSON.parse(String(value)); return Array.isArray(result) ? result : []; }
    catch { return []; }
};
const parseArray = (value: unknown): string[] => {
    try { const result = JSON.parse(String(value)); return Array.isArray(result) ? result.map(String) : []; }
    catch { return []; }
};
const validName = (name: string): boolean => {
    if (!/^[$_\p{ID_Start}][$_\p{ID_Continue}0-9]*$/u.test(name)) return false;
    try { parse(`const ${name} = 0`, {ecmaVersion: 2020}); return true; }
    catch { return false; }
};
const indentation = (depth: number): string => '    '.repeat(depth);
/** 模板字符串一次并进多少段 join / else if 链一次写多少级：再长的往下嵌套，深度由 PRINT_MAX_DEPTH 把关 */
const MAX_TEMPLATE_CHAIN = 100;
const MAX_ELSE_IF = 100;
/**
 * define 的形参标识符：参数名写得成标识符、且不和别的参数重名，就直接当形参名；否则形参叫 argN，真名写进模板
 * （`%s[number or text]`），编译器按模板里的名字建参数。
 */
const plainParameter = (name: string, n: number, names: string[], validator = validName): boolean => validator(name) && names.indexOf(name) === n &&
    !['arg', '_'].includes(name) && !/^arg\d+$/.test(name);
const parameterIdentifierList = (names: string[], validator = validName): string[] =>
    names.map((name, n) => plainParameter(name, n, names, validator) ? name : `arg${n + 1}`);
/** 对象写法 {键: 值} 里不能当键的名字：parser / 编译器靠这些键认出值的种类 */
const OBJECT_KEY_BLOCKED = new Set(['typed', 'reference', 'opcode', 'absent', 'empty', '__proto__', '$xy']);
const frameColor = (color: string): string => {
    const rgb = /^(\d{1,3}),\s*(\d{1,3}),\s*(\d{1,3})$/.exec(color);
    return rgb && rgb.slice(1).every(value => Number(value) <= 255) ?
        `#${rgb.slice(1).map(value => Number(value).toString(16).padStart(2, '0')).join('')}` : color;
};

/**
 * 打印的本体。track：同时记下每一段、每条语句在文本里的范围（printPage 用）；不开时和以前一样只出文本。
 * 有积木写不出来不在这里抛：记在结果的 missing / shared 和各段的 problems 里，由调用方决定（printDsl 抛 DslPrintError）。
 */
interface SegmentPreparation {
    schema: Schema;
    reservedJs: ReadonlySet<string>;
    reservedBlocks: ReadonlySet<string>;
    namespaceNames: string[];
    qualifiedNames: string[];
    extensionIds: ReturnType<typeof extensionIdsInSchema>;
    parameterNames: ReadonlySet<string>;
    prototypes: VmBlock[];
    roots: Map<string, VmBlock[]>;
    references: ReadonlySet<string>;
    known: ReadonlyMap<string, {variable: PrintVariable; scope: 'stage' | 'sprite'}>;
    commentByBlock: ReadonlyMap<string, CommentTable[string]>;
    returnTypes: Map<BlockTable, Map<string, string>>;
}

const prepareSegments = (blocks: BlockTable, comments: CommentTable, schemaInput: Schema,
    context: PrintContext): SegmentPreparation => {
    const schema = safeSchema(schemaInput);
    const namespaceNames = [...namespaceRoots(schema)];
    const qualifiedNames = [...qualifiedRoots(schema)];
    const parameterNames = new Set<string>();
    const prototypes: VmBlock[] = [];
    const roots = new Map<string, VmBlock[]>();
    const references = new Set<string>();
    for (const block of Object.values(blocks)) {
        if (block.opcode === 'procedures_prototype') {
            prototypes.push(block);
            for (const identifier of parameterIdentifierList(parseArray(block.mutation?.argumentnames))) parameterNames.add(identifier);
        }
        if (!block.shadow && (!block.parent || !blocks[block.parent] || block.topLevel === true)) {
            const entries = roots.get(block.id) ?? [];
            entries.push(block);
            roots.set(block.id, entries);
        }
        if (block.next) references.add(block.next);
        for (const input of Object.values(block.inputs ?? {})) {
            if (input.block) references.add(input.block);
            if (input.shadow) references.add(input.shadow);
        }
    }
    const known = new Map<string, {variable: PrintVariable; scope: 'stage' | 'sprite'}>();
    for (const variable of context.stage ?? []) if (!known.has(variable.id)) known.set(variable.id, {variable, scope: 'stage'});
    for (const variable of context.sprite ?? []) if (!known.has(variable.id)) known.set(variable.id, {variable, scope: 'sprite'});
    const commentByBlock = new Map<string, CommentTable[string]>();
    for (const comment of Object.values(comments)) {
        if (comment.blockId && !commentByBlock.has(comment.blockId)) commentByBlock.set(comment.blockId, comment);
    }
    return {schema, namespaceNames, qualifiedNames, parameterNames, prototypes, roots, references, known, commentByBlock,
        reservedJs: new Set([...namespaceNames, 'when', 'call', 'Math', 'Boolean',
            ...(moreDataTypesIds(schema).length ? SUGAR_NAMESPACES : [])]),
        reservedBlocks: new Set([...qualifiedNames, 'Boolean']), extensionIds: extensionIdsInSchema(schema as never),
        returnTypes: new Map()};
};

const printCore = (blocks: BlockTable, comments: CommentTable, frames: FrameTable, schemaInput: Schema,
    context: PrintContext, options: PrintOptions, track: boolean,
    selectedMarks?: {open: string; split: string; close: string} | null, prepared?: SegmentPreparation): PrintResult => {
    // Cache only primitive strings for this print; untyped callers retain the
    // original helper's coercion and side effects for non-string names.
    const nameValidity = new Map<string, boolean>();
    const validateName = (name: string): boolean => {
        if (typeof name !== 'string') return validName(name);
        if (nameValidity.has(name)) return nameValidity.get(name)!;
        const valid = validName(name);
        nameValidity.set(name, valid);
        return valid;
    };
    // 查表安全：积木字段值、操作码都是作品数据，`constructor` 这类名字不能命中原型
    const schema = prepared?.schema ?? safeSchema(schemaInput);
    // Optimistic markers: inspect only the generated text, not every field of the
    // entire page (especially when options.only prints a bounded segment).
    // A collision retries with markers selected from the plain generated text.
    const marks = track ? selectedMarks === undefined ? pickMarks([]) : selectedMarks : null;
    /** 记号的序号 → 它标的是什么 */
    const marked: Array<{kind: 'statement' | 'script' | 'frame' | 'decl' | 'note'; id: string | null}> = [];
    const mark = (kind: (typeof marked)[number]['kind'], id: string | null, text: string): string => {
        if (!marks) return text;
        marked.push({kind, id});
        return `${marks.open}${(marked.length - 1).toString(36)}${marks.split}${text}${marks.close}`;
    };
    /** 语句的范围不含结尾的分号（和解析器给的节点范围一致） */
    const markStatement = (id: string, text: string): string => !marks ? text :
        text.endsWith(';') ? `${mark('statement', id, text.slice(0, -1))};` : mark('statement', id, text);
    const js = (options.style ?? DEFAULT_PRINT_STYLE) === 'js';
    /** JS 风格里这些名字有语法含义（`data.length`、`Math.round`）：变量不能占用 */
    const reserved = prepared ? js ? prepared.reservedJs : prepared.reservedBlocks :
        new Set(js ? [...namespaceRoots(schema), 'when', 'call', 'Math', 'Boolean',
            ...(moreDataTypesIds(schema).length ? SUGAR_NAMESPACES : [])] : [...qualifiedRoots(schema), 'Boolean']);
    const visited = new Set<string>();
    /** schema 里已有的扩展 id：缺积木的操作码按最长前缀还原它的扩展（id 带下划线时不能只切第一段） */
    const extensionIds = prepared?.extensionIds ?? extensionIdsInSchema(schema as never);
    /** 打印不了的积木（见 DslPrintError），打完一遍统一报 */
    const missing = new Map<string, number>();
    const shared = new Set<string>();
    const declared = new Map<string, string>();
    const declaredTypes = new Map<string, PrintVariable['type']>();
    const usedNames = new Set<string>();
    const declarations: Array<{scope: string; name: string; text: string; id: string; identifier: string}> = [];
    /**
     * 这一页所有 define 的形参标识符（含 argN）。变量 / 列表的标识符不能和它们重名：体内读变量 `p` 和读形参 `p`
     * 写出来一模一样，重新编译只会当成形参。重名的变量改叫 `p2`（声明里的字符串名不变：`sprite.variable("p", 0)`）。
     */
    const localParameterNames = new Set<string>();
    const parameterNames = prepared?.parameterNames ?? localParameterNames;
    const only = options.only ? new Set(options.only) : null;
    const prototypes: VmBlock[] = prepared?.prototypes ?? [];
    const selectedRoots: VmBlock[] = [];
    const selectedReferences = new Set<string>();
    // Keep whole-page namespace/signature context. Reuse that unavoidable pass
    // for selected-root validation instead of scriptOrder's two graph scans and
    // sorting every root. Incoming next/input/shadow references still disqualify
    // a root, even when its stale topLevel flag says otherwise.
    if (prepared && only) {
        for (const id of only) {
            selectedRoots.push(...(prepared.roots.get(id) ?? []));
            if (prepared.references.has(id)) selectedReferences.add(id);
        }
    } else for (const block of Object.values(blocks)) {
        if (block.opcode === 'procedures_prototype') {
            prototypes.push(block);
            for (const identifier of parameterIdentifierList(parseArray(block.mutation?.argumentnames), validateName)) {
                localParameterNames.add(identifier);
            }
        }
        if (!only) continue;
        if (only.has(block.id) && !block.shadow && (!block.parent || !blocks[block.parent] || block.topLevel === true)) {
            selectedRoots.push(block);
        }
        if (block.next && only.has(block.next)) selectedReferences.add(block.next);
        for (const name of Object.keys(block.inputs ?? {})) {
            const input = block.inputs[name];
            if (input.block && only.has(input.block)) selectedReferences.add(input.block);
            if (input.shadow && only.has(input.shadow)) selectedReferences.add(input.shadow);
        }
    }
    // 整页那次打印定下来的名字先占住：这一次新登记的变量不能和它们重名
    const preset = options.identifiers ?? {};
    for (const identifier of Object.values(preset)) usedNames.add(identifier);
    for (const name of options.reservedNames ?? []) usedNames.add(name);
    /** hat 用掉的形参名，按先后 */
    const aliasLog: string[] = [];
    const register = (variable: PrintVariable, scope: 'stage' | 'sprite'): string => {
        if (declared.has(variable.id)) return declared.get(variable.id)!;
        // `_` 在 DSL 里是「空输入」的占位符，不能当变量名
        const base = validateName(variable.name) && variable.name !== '_' ? variable.name : '_variable';
        let identifier = base;
        if (Object.prototype.hasOwnProperty.call(preset, variable.id)) identifier = preset[variable.id];
        else for (let suffix = 2; usedNames.has(identifier) || reserved.has(identifier) || parameterNames.has(identifier); suffix++) {
            identifier = `${base}${suffix}`;
        }
        usedNames.add(identifier);
        declared.set(variable.id, identifier);
        declaredTypes.set(variable.id, variable.type);
        const kind = variable.type === 'broadcast_msg' ? 'broadcast' :
            `${scope}.${variable.type === 'list' ? 'list' : 'variable'}`;
        const fold = options.foldLists;
        const listValue = variable.value;
        // 大列表只读不写：声明里写占位 `[/* N items */]`，不展开几百项（写回时由读写层换回现值）
        const folded = !!fold && variable.type === 'list' && Array.isArray(listValue) && (listValue.length > fold.maxItems ||
            (listValue.length > 0 && (JSON.stringify(listValue) ?? '').length > fold.maxBytes));
        const initial = variable.type === 'broadcast_msg' ? '' : folded ? `, [/* ${(listValue as unknown[]).length} items */]` :
            `, ${scalar(variable.value ?? (variable.type === 'list' ? [] : 0))}`;
        declarations.push({scope: variable.type === 'broadcast_msg' ? 'broadcast' : scope, id: variable.id, identifier,
            name: variable.name, text: `const ${identifier} = ${kind}(${scalar(variable.name)}${initial});`});
        return identifier;
    };
    /*
     * 只声明这一页用到的变量 / 列表 / 广播（写入从不删变量，没声明的不会丢）：作品里有几千个变量时，每一页都把
     * 它们全声明一遍会让读出来的文字大几百 KB。上下文里的变量只是个字典（按 id 找名字、初始值、属于哪边），
     * 积木里引用到时才登记。写不成标识符的名字（`☁ 10`、`my variable`）都叫 `_variable`，重了往后编号；
     * 编号按这一页的积木遍历顺序走，同一页积木打印出来的文字是确定的。
     */
    const localKnown = new Map<string, {variable: PrintVariable; scope: 'stage' | 'sprite'}>();
    const known = prepared?.known ?? localKnown;
    if (!prepared) {
        for (const variable of context.stage ?? []) if (!known.has(variable.id)) localKnown.set(variable.id, {variable, scope: 'stage'});
        for (const variable of context.sprite ?? []) if (!known.has(variable.id)) localKnown.set(variable.id, {variable, scope: 'sprite'});
    }
    const variableField = (block: VmBlock, name: string): string | null => {
        const field = block.fields[name];
        if (!field) return null;
        const type = block.opcode === 'data_listcontents' || name === 'LIST' ? 'list' :
            block.opcode === 'event_broadcast_menu' || name === 'BROADCAST_OPTION' ? 'broadcast_msg' :
                schema[block.opcode]?.fields[name]?.variableType;
        if (!type) return null;
        const id = String(field.id ?? `${type}:${field.value}`);
        const broadcast = type === 'broadcast' || type === 'broadcast_msg';
        const normalized = broadcast ? 'broadcast_msg' : type === 'list' ? 'list' : '';
        const entry = known.get(id);
        const knownType = declaredTypes.get(id) ?? entry?.variable.type;
        if (knownType !== undefined && knownType !== normalized) return null;
        return register(entry?.variable ?? {id, name: String(field.value), type: normalized,
            value: type === 'list' ? [] : 0}, entry?.scope ?? (broadcast ? 'stage' : 'sprite'));
    };
    /** 当前 hat 回调里 椭圆参数名 → 形参标识符（体内的 ccw_hat_parameter 按它写成标识符） */
    let activeHatNames = new Map<string, string>();
    /** 当前回调里 可再生参数 reporter 的操作码 → 形参标识符（体内的这块 reporter 写成形参） */
    let activeBinderNames = new Map<string, string>();
    /** hat 形参不能叫的名字：分类名、语法里有含义的名字（和变量一样要避开） */
    let blockedAliases: Set<string> | null = null;
    const aliasBlocked = (): Set<string> => blockedAliases ??= new Set([...(prepared?.namespaceNames ?? namespaceRoots(schema)), ...(prepared?.qualifiedNames ?? qualifiedRoots(schema)),
        'when', 'call', 'Math', 'define', 'raw', 'frame', 'broadcast', 'stage', 'sprite', 'repeat', 'repeatUntil', 'wait',
        'waitUntil', 'stop', 'random', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'undefined', 'NaN', 'Infinity', 'Boolean',
        // 回调形参 _ 的意思是「这个参数不要」（重编时当空输入）：名字真叫 _ 的参数只能写成字符串位置形式
        '_']);
    let activeBranchNames = new Set<string>();
    /** 当前定义里 参数名 → 形参标识符 */
    let activeParameterNames = new Map<string, string>();
    /** 当前定义里 积木堆参数（%p）的参数 id → 形参标识符：身体里的椭圆按 paramid 认，不按名字 */
    let defineBranchIds = new Map<string, string>();
    /**
     * 包着当前位置的调用 C 口，外层在前：这个口的积木堆参数 id → 口的回调形参标识符。
     * 拖进 C 口的 %p 椭圆属于被调用的那块积木，按 paramid 认；写成口的回调形参，
     * 外面的 define 就算有同名参数也不会认错。
     */
    let mouthScopes: Array<Map<string, string>> = [];
    /** 参数 id → 参数名，用来给口的回调形参起名 */
    const branchParameterNames = new Map<string, string>();
    {
        const external = options.procedures;
        const sources = [...(external && external !== blocks ? Object.values(external) : []), ...Object.values(blocks)];
        for (const block of sources) {
            if (block.opcode !== 'procedures_prototype' || typeof block.mutation?.proccode !== 'string') continue;
            const ids = parseArray(block.mutation.argumentids);
            const names = parseArray(block.mutation.argumentnames);
            const types = [...block.mutation.proccode.matchAll(/%([snbcp])/g)].map(match => match[1]);
            ids.forEach((id, index) => { if (types[index] === 'p') branchParameterNames.set(id, names[index] ?? ''); });
        }
    }
    /** 第 index 个参数（积木堆参数）归哪个口：后面最近的口，没有就前面最近的口（和 VM 的 branchArgumentOwner 同一条） */
    const branchOwner = (types: string[], index: number): number => {
        for (let i = index + 1; i < types.length; i++) if (types[i] === 'c') return i;
        for (let i = index - 1; i >= 0; i--) if (types[i] === 'c') return i;
        return -1;
    };
    /** 一段积木（含输入里的）里所有非影子的积木堆参数椭圆的 paramid */
    const branchReportersIn = (start: string | null): Set<string> => {
        const found = new Set<string>();
        const seen = new Set<string>();
        const walk = (id: string | null | undefined): void => {
            for (let at = id; at && blocks[at] && !seen.has(at); at = blocks[at].next) {
                seen.add(at);
                const block = blocks[at];
                if (block.opcode === 'argument_reporter_branch' && !block.shadow && typeof block.mutation?.paramid === 'string') {
                    found.add(block.mutation.paramid);
                }
                for (const input of Object.values(block.inputs ?? {})) {
                    walk(input.block);
                    if (input.shadow && input.shadow !== input.block) walk(input.shadow);
                }
            }
        };
        walk(start);
        return found;
    };
    /** 一段积木里引用到的外层形参：这段要是写成调用 C 口的回调，口的形参不能遮住它们 */
    const outerParametersIn = (start: string | null, ownedIds: Set<string>): Set<string> => {
        const found = new Set<string>();
        const seen = new Set<string>();
        const add = (alias: string | undefined): void => { if (alias) found.add(alias); };
        const walk = (id: string | null | undefined): void => {
            for (let at = id; at && blocks[at] && !seen.has(at); at = blocks[at].next) {
                seen.add(at);
                const block = blocks[at];
                const name = String(block.fields?.VALUE?.value ?? '');
                if (block.opcode === 'argument_reporter_string_number' || block.opcode === 'argument_reporter_boolean' ||
                    block.opcode === 'procedures_run_branch') {
                    add(activeParameterNames.get(name));
                } else if (block.opcode === 'argument_reporter_branch' && !block.shadow) {
                    const paramid = typeof block.mutation?.paramid === 'string' ? block.mutation.paramid : undefined;
                    if (paramid !== undefined && !ownedIds.has(paramid)) {
                        add([...mouthScopes].reverse().map(item => item.get(paramid)).find(Boolean) ?? defineBranchIds.get(paramid));
                    }
                } else if (block.opcode === 'ccw_hat_parameter' && !block.shadow) {
                    add(activeHatNames.get(name));
                }
                if (!block.shadow && activeBinderNames.has(block.opcode)) add(activeBinderNames.get(block.opcode));
                for (const [key, field] of Object.entries(block.fields ?? {})) {
                    const fieldType = block.opcode === 'data_listcontents' || key === 'LIST' ? 'list' :
                        schema[block.opcode]?.fields[key]?.variableType;
                    if (field && fieldType && fieldType !== 'broadcast_msg') {
                        const variableId = String(field.id ?? `${fieldType === 'list' ? 'list' : ''}:${field.value}`);
                        const identifier = declared.get(variableId);
                        const variableName = identifier ?? known.get(variableId)?.variable.name ?? String(field.value);
                        if (validName(variableName)) add(variableName);
                    }
                }
                for (const input of Object.values(block.inputs ?? {})) {
                    if (!input) continue;
                    walk(input.block);
                    if (input.shadow && input.shadow !== input.block) walk(input.shadow);
                }
            }
        };
        walk(start);
        return found;
    };
    /**
     * 数字框、文字框、取色器这类输入框里的值。先写成普通字面量（数字不加引号、原文写法照抄），再用编译器
     * 同一条规则（inferShadow）算这个字面量会编成哪种输入框：对得上就这么写，对不上就包一层 `int(…)` /
     * `text(…)` 写明种类。这样打印出来的每一处都能原样编回同一种输入框、同一个值。
     */
    const typedLiteral = (child: VmBlock, expected: string | undefined, bare = false): string | null => {
        const kind = typedKindOf(child.opcode);
        if (!kind) return null;
        const raw = Object.values(child.fields)[0]?.value;
        const text = String(raw ?? '');
        // JS 风格的比较、赋值：规范写法的数字文字（1、-0.5）写成裸数字，编回来仍是同一个文字框（`v > 1` 不是字符串比较）
        if (bare && kind === 'text' && isNumberText(text) &&
            inferShadow(expected, Number(text), true) === child.opcode) return text;
        const numeric = kind !== 'text' && kind !== 'color' && (typeof raw === 'number' ?
            Number.isFinite(raw) && !Object.is(raw, -0) : NUMBER_SOURCE.test(text) && Number.isFinite(Number(text)));
        const plain = numeric ? typeof raw === 'number' ? scalar(raw) : text : scalar(text);
        const inferred = inferShadow(expected, numeric ? Number(text) : text, numeric);
        return inferred === child.opcode ? plain : `${kind}(${plain})`;
    };
    const primary = (text: string): Printed => ({text, prec: PRIMARY});
    /** 自制积木的返回类型（这一页的定义 + options.procedures 里的），按 proccode */
    let returnTypes: Map<string, string> | null = null;
    const returnTypeOf = (code: string): string | undefined => {
        if (!returnTypes) {
            const external = options.procedures;
            const sourceTable = external ?? blocks;
            const cached = prepared?.returnTypes.get(sourceTable);
            if (cached) { returnTypes = cached; return returnTypes.get(code); }
            returnTypes = new Map();
            // Local prototypes were indexed while reserving their parameter
            // names. Retain external-first/local-last precedence, without a
            // second scan of the full local graph (or the same external table).
            const sources = external && external !== blocks ? [Object.values(external), prototypes] : [prototypes];
            for (const source of sources) for (const block of source) {
                const mutation = block.opcode === 'procedures_prototype' ? block.mutation : undefined;
                if (!mutation?.proccode) continue;
                returnTypes.set(String(mutation.proccode), String(mutation.returntype ??
                    ((mutation.isreporter === true || mutation.isreporter === 'true') ? 'string' : 'none')));
            }
            prepared?.returnTypes.set(sourceTable, returnTypes);
        }
        return returnTypes.get(code);
    };
    /**
     * 这块积木放在布尔槽里，重新编译（不带原积木）会不会被拒：和 compiler.ts 里 E_SLOT_TYPE「requires a Boolean reporter」同一条判据。
     * 查不到返回类型的调用（定义不在这一页、也没传 procedures）不包，和以前一样。
     */
    const forcedIntoBoolean = (child: VmBlock): boolean => {
        const spec = schema[child.opcode];
        if (!spec) return false;
        if (child.opcode === 'procedures_call_with_return') {
            const type = returnTypeOf(String(child.mutation?.proccode ?? ''));
            return type !== undefined && type !== 'boolean';
        }
        return spec.shape !== 'boolean';
    };
    const valueRaw = (id: string | null, depth: number, expected?: string, slot: Slot = {}): Printed => {
        if (!id || !blocks[id]) return primary('_');
        const child = blocks[id];
        // 布尔槽里的 1 = 1 / 1 = 0 就是 true / false（编译器把 true / false 编成这个结构）
        if (js && slot.boolean && child.opcode === 'operator_equals') {
            const truth = booleanLiteralBlock(child);
            const owner = child.parent ? blocks[child.parent] : undefined;
            const holder = owner && Object.values(owner.inputs).find(item => item.block === id);
            if (truth !== null && !hasComment(child) && (slot.boolean === 'return' || (holder && !holder.shadow))) {
                visited.add(id);
                for (const input of Object.values(child.inputs)) if (input.block) visited.add(input.block);
                return primary(String(truth));
            }
        }
        if (child.opcode === 'data_variable') {
            visited.add(id);
            return primary(variableField(child, 'VARIABLE') ?? '_');
        }
        if (child.opcode === 'data_listcontents') {
            visited.add(id);
            return primary(variableField(child, 'LIST') ?? '_');
        }
        if (!child.shadow && activeBinderNames.has(child.opcode) && !visited.has(id) && !Object.keys(child.fields).length &&
            !Object.keys(child.inputs).length && !meaningfulMutation(child)) {
            // 回调体里引用参数槽的可再生 reporter：写成形参
            visited.add(id);
            aliasUse.add(activeBinderNames.get(child.opcode) as string);
            return primary(activeBinderNames.get(child.opcode) as string);
        }
        if (child.opcode === 'ccw_hat_parameter' && !child.shadow && activeHatNames.size) {
            // hat 回调体里引用参数椭圆：写成形参；没对上名字的（拖出来用的别处的椭圆）保留 ccw.hat_parameter("x")
            const alias = activeHatNames.get(String(child.fields.VALUE?.value));
            if (alias && !visited.has(id) && Object.keys(child.fields).join() === 'VALUE' &&
                !Object.keys(child.inputs).length && !meaningfulMutation(child)) {
                visited.add(id);
                aliasUse.add(alias);
                return primary(alias);
            }
        }
        if (child.opcode === 'argument_reporter_string_number' || child.opcode === 'argument_reporter_boolean') {
            const name = String(child.fields.VALUE?.value ?? '');
            const parameter = activeParameterNames.get(name);
            if (parameter) {
                visited.add(id);
                return primary(parameter);
            }
            // 定义之外（或定义里没有这个参数）的参数积木：Scratch 允许拖出来用，照积木原样写
        }
        if (child.opcode === 'argument_reporter_branch' && !child.shadow) {
            const name = String(child.fields.VALUE?.value ?? '');
            const paramid = typeof child.mutation?.paramid === 'string' ? child.mutation.paramid : undefined;
            // 积木堆参数椭圆按 paramid 认：先看包着它的调用 C 口（里层在前），再看所在的 define
            if (paramid !== undefined) {
                for (let i = mouthScopes.length - 1; i >= 0; i--) {
                    const alias = mouthScopes[i].get(paramid);
                    if (alias) {
                        visited.add(id);
                        return primary(alias);
                    }
                }
                const own = defineBranchIds.get(paramid);
                if (own) {
                    visited.add(id);
                    return primary(own);
                }
            } else if (!mouthScopes.length) {
                // 没有 paramid 的旧椭圆：照旧按名字认所在 define 的参数
                const parameter = activeParameterNames.get(name);
                if (parameter) {
                    visited.add(id);
                    return primary(parameter);
                }
            }
            // 不属于任何包着它的作用域（比如拖到别处的椭圆）：照积木原样写
        }
        const literal = literalShadow(child);
        if (literal !== undefined) {
            visited.add(id);
            const name = Object.keys(child.fields)[0];
            const variable = name && variableField(child, name);
            if (variable) return primary(variable);
            // gandiScene 的场景菜单：存的是场景 id，写成场景名（重名 / 会被解析到别处就保留 id，见 menuRefs.ts）
            const shown = options.sceneMenus && isSceneMenuOpcode(child.opcode) && typeof literal === 'string' ?
                displaySceneMenuValue(literal, options.sceneMenus.scenes) : literal;
            const text = typedLiteral(child, expected, js && slot.bare) ?? scalar(shown);
            // 负数字面量按一元负号的优先级；纯字符串字面量标记出来（`+` 看到它会读成拼接）
            return {text, prec: /^-/.test(text) ? UNARY : PRIMARY, str: /^"(?:[^"\\]|\\.)*"$/.test(text)};
        }
        return renderP(child, depth);
    };
    // 带注释的 reporter（变量、参数、运算……）写成 (JSDoc 注释 表达式)：括号让注释明确挂在这一整块上，解析器按「表达式前面
    // 紧贴的注释」认回来；不带括号的话「注释 a + b」分不清是挂在 a 还是挂在 +。
    const valueP = (id: string | null, depth: number, expected?: string, slot: Slot = {}): Printed => {
        if (depth > PRINT_MAX_DEPTH) throw new DslTooDeepError(PRINT_MAX_DEPTH);
        if (depth + treeExtra > PRINT_MAX_TREE_DEPTH) throw new DslTooDeepError(PRINT_MAX_TREE_DEPTH);
        const raw = valueRaw(id, depth, expected, slot);
        const child = id ? blocks[id] : undefined;
        // 布尔槽里硬放着一块圆形积木：写成 Boolean(...)，不然这段文本离开原积木就编不回去（E_SLOT_TYPE）
        const printed: Printed = (slot.boolean === true || slot.check) && child && !child.shadow && raw.text !== '_' && forcedIntoBoolean(child) &&
            !parameterIdentifiers().has('Boolean') ? {text: `Boolean(${raw.text})`, prec: PRIMARY} : raw;
        const note = child && !child.shadow ? commentOf(child) : undefined;
        if (!note) return printed;
        return {...printed, text: `(${encodeComment(String(note.text ?? ''), indentation(depth))} ${printed.text})`, prec: PRIMARY,
            negated: undefined};
    };
    const value = (id: string | null, depth: number, expected?: string): string => valueP(id, depth, expected).text;
    const renderP = (block: VmBlock, depth: number): Printed => {
        if (js) {
            const printed = jsExpression(block, depth);
            if (printed) return printed;
        }
        return {text: render(block, depth), prec: PRIMARY, str: block.opcode === 'operator_join'};
    };
    /*
     * ───────── JS 风格（style: 'js'）─────────
     *
     * 控制、运算、赋值写成 JavaScript 语句和表达式，其余积木仍是 `分类.名字(...)`。每一种写法都对着 parser.ts
     * 里的降级规则：打印出来的文字重新编译，必须得到同一棵积木树。判据：
     *  - 只认标准形态的积木：无 mutation（或只有 tagName / children）、所有输入字段都在位置参数里；
     *  - 凡是重新解析会变样的组合（`+` 遇到 join、`while (true)`、左折叠 join、相邻字面量的模板……）一律回退成积木式调用。
     */
    const PRIMARY = 20;
    const MEMBER = 18;
    const UNARY = 16;
    /** check：这是个布尔槽（自制积木的 %b 参数），只用来决定要不要包 Boolean(...)，不改别的写法 */
    type Slot = {bare?: boolean; boolean?: boolean | 'return'; check?: boolean};
    const wrap = (item: Printed, min: number): string => item.prec >= min ? item.text : `(${item.text})`;
    const wrapMember = (item: Printed): string =>
        item.prec >= MEMBER && !/^-?(?:\d|\.\d)/.test(item.text) ? item.text : `(${item.text})`;
    /** 二元运算：同级时左结合（右操作数同级要加括号）；比较不能连写，两边同级都要括号；`**` 右结合 */
    const binaryText = (operator: string, prec: number, left: Printed, right: Printed, kind: 'left' | 'right' | 'compare' = 'left'): Printed => {
        const leftMin = operator === '**' ? UNARY + 1 : kind === 'compare' ? prec + 1 : prec;
        const rightMin = kind === 'right' ? prec : prec + 1;
        return {text: `${wrap(left, leftMin)} ${operator} ${wrap(right, rightMin)}`, prec};
    };
    const meaningfulMutation = (block: VmBlock): boolean => !!block.mutation &&
        Object.keys(block.mutation).some(key => key !== 'tagName' && key !== 'children');
    /** 能写成 JS 的前提：积木的形状就是 schema 里的标准形状（输入字段都在位置参数里、没有可增减的变体） */
    const standardSpec = (block: VmBlock): BlockSpec | null => {
        const base = schema[block.opcode];
        if (!base || meaningfulMutation(block)) return null;
        const dynamic = dynamicShape(block.opcode, base, [], block);
        if (dynamic?.mutation) return null;
        const spec = dynamic?.spec ?? base;
        const names = spec.parameters ?? [...Object.keys(block.fields), ...Object.keys(block.inputs)];
        const actual = [...Object.keys(block.fields), ...Object.keys(block.inputs)];
        return actual.every(name => names.includes(name)) && !actual.some(name => block.fields[name] && block.inputs[name]) ?
            spec : null;
    };
    const parameterIdentifiers = (): Set<string> => new Set(activeParameterNames.values());
    /** 积木 id → 挂在它上面的注释（每块积木都要查，不能每次扫整张注释表） */
    const localComments = new Map<string, CommentTable[string]>();
    const commentByBlock = prepared?.commentByBlock ?? localComments;
    if (!prepared) for (const comment of Object.values(comments)) {
        if (comment.blockId && !commentByBlock.has(comment.blockId)) localComments.set(comment.blockId, comment);
    }
    const commentOf = (block: VmBlock): CommentTable[string] | undefined => block.comment ?
        comments[String(block.comment)] : commentByBlock.get(block.id);
    const hasComment = (block: VmBlock): boolean => !!block.comment || commentByBlock.has(block.id);
    const BINARY_OPERATORS = dict<[string, number, 'left' | 'right' | 'compare']>({
        operator_subtract: ['-', 13, 'left'], operator_multiply: ['*', 14, 'left'], operator_divide: ['/', 14, 'left'],
        operator_mod: ['%', 14, 'left'], operator_power: ['**', 15, 'right'], operator_gt: ['>', 10, 'compare'],
        operator_lt: ['<', 10, 'compare'], operator_equals: ['==', 9, 'compare'], operator_strictequals: ['===', 9, 'compare'],
        operator_and: ['&&', 5, 'left'], operator_or: ['||', 4, 'left']
    });
    /** 常见的数学函数：操作符字段 → Math 方法 */
    const MATH_NAMES = dict({abs: 'abs', floor: 'floor', ceiling: 'ceil', sqrt: 'sqrt', ln: 'log',
        log: 'log10', 'e ^': 'exp'});
    const TRIG_NAMES = new Set(['sin', 'cos', 'tan', 'asin', 'acos', 'atan']);
    /** `not` 里是这四种比较时写成 != <= >= !== */
    const NEGATED_OPERATORS = dict<[string, number]>({operator_equals: ['!=', 9], operator_gt: ['<=', 10],
        operator_lt: ['>=', 10], operator_strictequals: ['!==', 9]});
    let inJsLoop = false;
    /** 模板字符串里 join 链上累计多嵌的层数（见 PRINT_MAX_TREE_DEPTH） */
    let treeExtra = 0;
    /** 正在打印 define 的体（return 语句只能写在里面） */
    let inDefine = false;
    /** 模板字符串里一段原样文字的转义：反引号、反斜杠、美元加花括号、控制字符和孤立代理 */
    const escapeTemplate = (text: string): string => {
        let result = '';
        for (let index = 0; index < text.length; index++) {
            const char = text[index];
            const code = text.charCodeAt(index);
            const unicode = (): string => '\\u' + code.toString(16).padStart(4, '0');
            if (char === '\\' || char === '\u0060') result += '\\' + char;
            else if (char === '$' && text[index + 1] === '{') result += '\\$';
            else if (char === '\n') result += '\\n';
            else if (char === '\r') result += '\\r';
            else if (char === '\t') result += '\\t';
            else if (code < 0x20 || code === 0x2028 || code === 0x2029) result += unicode();
            else if (code >= 0xd800 && code <= 0xdbff) {
                const next = text.charCodeAt(index + 1);
                if (next >= 0xdc00 && next <= 0xdfff) { result += char + text[index + 1]; index++; } else result += unicode();
            } else if (code >= 0xdc00 && code <= 0xdfff) result += unicode();
            else result += char;
        }
        return result;
    };
    /** 输入里直接放的文字字面量（text 影子，字段是字符串）：模板字符串里能写成原样文字的部分 */
    const literalText = (id: string | null | undefined): string | null => {
        const child = id ? blocks[id] : undefined;
        if (!child || child.opcode !== 'text' || !child.shadow || visited.has(child.id)) return null;
        const raw = child.fields.TEXT?.value;
        return typeof raw === 'string' && raw !== '' ? raw : null;
    };
    /** 1 = 1 / 1 = 0 且两边都是文字框：编译器把 true / false 编成的那个结构 */
    const booleanLiteralBlock = (equals: VmBlock): boolean | null => {
        if (equals.opcode !== 'operator_equals' || meaningfulMutation(equals) ||
            Object.keys(equals.fields).length || visited.has(equals.id)) return null;
        const names = Object.keys(equals.inputs);
        if (names.length !== 2 || !names.includes('OPERAND1') || !names.includes('OPERAND2')) return null;
        const texts = ['OPERAND1', 'OPERAND2'].map(name => {
            const operand = equals.inputs[name];
            const shadow = operand.block ? blocks[operand.block] : undefined;
            return shadow && operand.block === operand.shadow && shadow.opcode === 'text' && shadow.shadow &&
                Object.keys(shadow.fields).join() === 'TEXT' && !Object.keys(shadow.inputs).length ?
                String(shadow.fields.TEXT.value) : null;
        });
        return texts[0] === '1' && (texts[1] === '1' || texts[1] === '0') ? texts[1] === '1' : null;
    };
    const isBooleanLiteral = (input: VmInput | undefined): boolean | null =>
        input?.block && blocks[input.block] && !input.shadow ? booleanLiteralBlock(blocks[input.block]) : null;
    const isNumberText = (text: string): boolean => NUMBER_SOURCE.test(text) && String(Number(text)) === text;
    /**
     * 表达式的 JS 写法；不是 JS 写得出来的积木返回 null（调用方回退成积木式调用）。
     * 先只看积木形状决定能不能写（不碰 visited），决定写了才打印操作数。
     */
    /** 「高级数据结构」的 JavaScript 糖（schema 里有这个扩展才有，见 sugar/moreDataTypesPrint.ts） */
    const mdt = js && options.sugar !== false ? createMdtPrinter({blocks, schema, visited, valueP, hasComment, meaningfulMutation,
        blocked: name => parameterIdentifiers().has(name), callbackPlan: block => planCallback(block),
        printCallback: (plan, depth, options) => printCallback(plan as CallbackPlan, depth, options)}) : null;
    /** 调用的第一个参数是对象字面量 {…} 会被读成具名参数：高级数据结构的对象糖放在那里要加括号 */
    const guardFirst = (parts: string[]): string[] => mdt && parts.length && parts[0].startsWith('{') ?
        [`(${parts[0]})`, ...parts.slice(1)] : parts;
    const jsExpression = (block: VmBlock, depth: number): Printed | null => {
        if (visited.has(block.id)) return null;
        const sugar = mdt ? mdt.expression(block, depth) : null;
        if (sugar) return sugar;
        const spec = standardSpec(block);
        if (!spec) return null;
        const opcode = block.opcode;
        const names = spec.parameters ?? [];
        const operandCache = new Map<string, Printed>();
        const operand = (name: string, slot: Slot = {}): Printed => {
            let printed = operandCache.get(name);
            if (!printed) {
                const input = block.inputs[name];
                printed = input ? valueP(input.block ?? null, depth + 1, spec.inputs[name]?.shadowOpcode, slot) :
                    {text: 'null', prec: PRIMARY};
                operandCache.set(name, printed);
            }
            return printed;
        };
        const callForm = (): Printed => ({text: `${displayOpcode(opcode, spec.category)}(${guardFirst(names.map(name =>
            block.fields[name] ? scalar(block.fields[name].value) : operand(name).text)).join(', ')})`,
        prec: PRIMARY, str: opcode === 'operator_join'});
        const objectBlock = (name: string): VmBlock | undefined => {
            const input = block.inputs[name];
            return input?.block ? blocks[input.block] : undefined;
        };
        const begin = (): void => { visited.add(block.id); };
        if (opcode === 'operator_add') {
            begin();
            const left = operand('NUM1');
            const right = operand('NUM2');
            return left.str || right.str ? callForm() : binaryText('+', 13, left, right);
        }
        if (BINARY_OPERATORS[opcode]) {
            const [operator, prec, kind] = BINARY_OPERATORS[opcode];
            const logic = opcode === 'operator_and' || opcode === 'operator_or';
            const slot: Slot = logic ? {boolean: true} : {bare: true};
            begin();
            const left = operand(names[0], slot);
            const right = operand(names[1], slot);
            // 0 - x 写成 -x；x 本身是数字字面量时 -5 会被读成负数字面量，保持 0 - 5
            if (opcode === 'operator_subtract' && left.text === '0' && !/^-?(?:\d|\.\d)/.test(right.text)) {
                const inner = right.prec >= UNARY && !right.text.startsWith('-') ? right.text : `(${right.text})`;
                return {text: `-${inner}`, prec: UNARY, negated: right.text};
            }
            return binaryText(operator, prec, left, right, kind);
        }
        if (opcode === 'operator_not') {
            const input = block.inputs.OPERAND;
            const inner = input?.block ? blocks[input.block] : undefined;
            // 里面那块带注释时不折成 != <= >=（折了注释没处挂）
            const innerSpec = inner && !visited.has(inner.id) && !hasComment(inner) && NEGATED_OPERATORS[inner.opcode] ? standardSpec(inner) : null;
            if (inner && innerSpec && !input?.shadow) {
                const [operator, prec] = NEGATED_OPERATORS[inner.opcode];
                begin();
                visited.add(inner.id);
                const innerNames = innerSpec.parameters ?? [];
                const print = (name: string): Printed => {
                    const operandInput = inner.inputs[name];
                    return operandInput ? valueP(operandInput.block ?? null, depth + 1, innerSpec.inputs[name]?.shadowOpcode,
                        {bare: true}) : {text: 'null', prec: PRIMARY};
                };
                return binaryText(operator, prec, print(innerNames[0]), print(innerNames[1]), 'compare');
            }
            begin();
            return {text: `!${wrap(operand('OPERAND', {boolean: true}), UNARY)}`, prec: UNARY};
        }
        if (opcode === 'operator_ternary') {
            begin();
            const condition = operand('CONDITION', {boolean: true});
            return {text: `${wrap(condition, 4)} ? ${operand('THEN').text} : ${operand('ELSE').text}`, prec: 3};
        }
        if (opcode === 'operator_round' || opcode === 'operator_mathop') {
            const mathop = opcode === 'operator_mathop';
            const field = String(block.fields.OPERATOR?.value);
            if (mathop && (!block.fields.OPERATOR || block.inputs.OPERATOR)) return null;
            const trig = mathop && TRIG_NAMES.has(field);
            const name = trig ? field : mathop ? MATH_NAMES[field] && `Math.${MATH_NAMES[field]}` : 'Math.round';
            if (!name || parameterIdentifiers().has(trig ? field : 'Math')) return null;
            begin();
            return {text: `${name}(${operand('NUM').text})`, prec: PRIMARY};
        }
        if (opcode === 'operator_length' || opcode === 'operator_letter_of' || opcode === 'operator_contains') {
            const holder = objectBlock(opcode === 'operator_contains' ? 'STRING1' : 'STRING');
            if (holder?.opcode === 'data_listcontents') return null;
            // 高级数据结构开着时 `x[i]` 是属性访问（只有字符串字面量 / 模板后面的 [i] 才是取字符）、`o.k.length` 会被提醒：写成块式
            if (mdt && opcode === 'operator_length' && mdt.isMdtBlock(holder?.id)) return null;
            if (mdt && opcode === 'operator_letter_of') {
                // 先试着打印接收者：不是字符串字面量 / 模板就放弃（还原 visited，由块式调用重新打印）
                const snapshot = new Set(visited);
                begin();
                if (!operand('STRING').str) {
                    visited.clear();
                    snapshot.forEach(item => visited.add(item));
                    return null;
                }
                return {text: `${wrapMember(operand('STRING'))}[${operand('LETTER').text}]`, prec: MEMBER};
            }
            begin();
            if (opcode === 'operator_length') return {text: `${wrapMember(operand('STRING'))}.length`, prec: MEMBER};
            if (opcode === 'operator_letter_of') {
                return {text: `${wrapMember(operand('STRING'))}[${operand('LETTER').text}]`, prec: MEMBER};
            }
            return {text: `${wrapMember(operand('STRING1'))}.includes(${operand('STRING2').text})`, prec: MEMBER};
        }
        if (opcode === 'operator_join') {
            // 右折叠链 join(a, join(b, c)) 写成模板字符串 `a${b}c`；左折叠、相邻字面量、空串部分保持积木式
            const first = objectBlock('STRING1');
            if (first?.opcode === 'operator_join') return null;
            const chain: VmBlock[] = [block];
            for (let last = block; ;) {
                const tail = last.inputs.STRING2?.block ? blocks[last.inputs.STRING2.block] : undefined;
                if (!tail || tail.opcode !== 'operator_join' || visited.has(tail.id) || hasComment(tail) || chain.length >= MAX_TEMPLATE_CHAIN || chain.includes(tail) ||
                    !standardSpec(tail)) break;
                const head = tail.inputs.STRING1?.block ? blocks[tail.inputs.STRING1.block] : undefined;
                // 左折叠的一节不并进链：它留给上一节的末尾部分，按它自己的形状打印
                if (head?.opcode === 'operator_join') break;
                chain.push(tail);
                last = tail;
            }
            const slots = chain.map(link => link.inputs.STRING1);
            const tailInput = chain[chain.length - 1].inputs.STRING2;
            const all = [...slots, tailInput];
            if (all.some(item => !item)) return null;
            const kinds = all.map(item => literalText(item.block));
            for (const link of chain) visited.add(link.id);
            // 紧挨着的两段文字写在一起会并成一段：后一段写成 ${"..."}
            let previousChunk = false;
            const text = all.map((item, index) => {
                const literal = kinds[index];
                if (literal !== null && !previousChunk) {
                    previousChunk = true;
                    visited.add(item.block as string);
                    return escapeTemplate(literal);
                }
                previousChunk = false;
                // 链上第 index 段在积木树里嵌了 index 层（右折叠的 join）：文字里是平的，但编译时是递归深度，单独记账
                const savedExtra = treeExtra;
                treeExtra += index;
                try { return `\${${valueP(item.block ?? null, depth + 1, 'text').text}}`; } finally { treeExtra = savedExtra; }
            }).join('');
            return {text: `\`${text}\``, prec: PRIMARY, str: true};
        }
        if (opcode === 'data_lengthoflist' || opcode === 'data_itemoflist' || opcode === 'data_listcontainsitem' ||
            opcode === 'data_itemnumoflist') {
            const list = block.fields.LIST && !block.inputs.LIST ? variableField(block, 'LIST') : null;
            if (!list || parameterIdentifiers().has(list)) return null;
            begin();
            if (opcode === 'data_lengthoflist') return {text: `${list}.length`, prec: MEMBER};
            if (opcode === 'data_itemoflist') return {text: `${list}[${operand('INDEX', {bare: true}).text}]`, prec: MEMBER};
            if (opcode === 'data_listcontainsitem') return {text: `${list}.includes(${operand('ITEM', {bare: true}).text})`, prec: MEMBER};
            return {text: `${list}.indexOf(${operand('ITEM', {bare: true}).text})`, prec: MEMBER};
        }
        return null;
    };

    const jsBraces = (id: string | null, depth: number, loop?: boolean): string => {
        const saved = inJsLoop;
        if (loop !== undefined) inJsLoop = loop;
        const body = stack(id, depth + 1);
        inJsLoop = saved;
        return body ? `{\n${body}\n${indentation(depth)}}` : '{}';
    };
    const LOOP_BLOCKS = new Set(['control_forever', 'control_while', 'control_repeat', 'control_repeat_until', 'control_for_each']);
    /** 这一串积木里有没有 break 能跳出外面这一层循环（和 parser 的 hasBreak 同一条规则：嵌套的循环自己接住 break） */
    const containsBreak = (id: string | null, seen = new Set<string>()): boolean => {
        for (let current = id; current && blocks[current] && !seen.has(current); current = blocks[current].next ?? null) {
            seen.add(current);
            const block = blocks[current];
            if (block.opcode === 'control_break') return true;
            if (LOOP_BLOCKS.has(block.opcode)) continue;
            for (const [name, input] of Object.entries(block.inputs)) {
                const isStack = name.startsWith('SUBSTACK') || schema[block.opcode]?.inputs[name]?.type === 'stack';
                if (isStack && containsBreak(input.block ?? null, seen)) return true;
            }
        }
        return false;
    };
    /** if / if-else 的标准形状：条件和各分支的输入都在（缺了的会被读成「有输入但空着」，不是同一块） */
    const ifShape = (block: VmBlock): boolean => (block.opcode === 'control_if' || block.opcode === 'control_if_else') &&
        !block.shadow && !!standardSpec(block) && !!block.inputs.SUBSTACK &&
        (block.opcode === 'control_if' || !!block.inputs.SUBSTACK2);
    /** 匹配积木的 JS 写法；写不成返回 null（回退成积木式调用） */
    const switchStatement = (block: VmBlock, depth: number): string | null => {
        /*
         * 匹配（#601）写成 JS 的 switch：每条 case 末尾一个 break（积木不贯穿），「其他情况」空着就不写 default。
         * case 体里的「跳出循环」不能写成 break（那是跳出 switch），所以体里一律不当作 JS 循环，
         * 它会打印成积木式的 control.break()。比较规则是 Scratch 的「=」，不是 JS 的 ===。
         */
        if (block.shadow || !block.inputs.VALUE) return null;
        const base = schema[block.opcode];
        const shape = base ? dynamicShape(block.opcode, base, [], block) : null;
        if (!shape || shape.error || !shape.spec.parameters) return null;
        const names = shape.spec.parameters;
        if ([...Object.keys(block.inputs), ...Object.keys(block.fields)].some(name => !names.includes(name))) return null;
        const count = shape.counts[0];
        const caseSlot = (name: string): Printed => {
            const input = block.inputs[name];
            return input ? valueP(input.block ?? null, depth + 2, input.shadow ? blocks[input.shadow]?.opcode : undefined, {bare: true}) :
                {text: '""', prec: PRIMARY};
        };
        const body = (name: string): string => {
            const saved = inJsLoop;
            inJsLoop = false;
            try { return stack(block.inputs[name]?.block ?? null, depth + 2); } finally { inJsLoop = saved; }
        };
        visited.add(block.id);
        const subject = valueP(block.inputs.VALUE.block ?? null, depth + 1,
            block.inputs.VALUE.shadow ? blocks[block.inputs.VALUE.shadow]?.opcode : undefined, {bare: true});
        const inner = indentation(depth + 1);
        const lines = [`switch (${subject.text}) {`];
        for (let i = 1; i <= count; i++) {
            lines.push(`${inner}case ${caseSlot(i === 1 ? 'CASE' : `CASE${i}`).text}:`);
            const text = body(i === 1 ? 'SUBSTACK' : `SUBSTACK${i + 1}`);
            if (text) lines.push(text);
            lines.push(`${indentation(depth + 2)}break;`);
        }
        const fallback = body('SUBSTACK2');
        if (fallback) lines.push(`${inner}default:`, fallback);
        lines.push(`${indentation(depth)}}`);
        return lines.join('\n');
    };
    /** 语句的 JS 写法（含结尾分号 / 右花括号）；写不成返回 null，调用方回退成积木式调用 */
    const jsStatement = (block: VmBlock, depth: number): string | null => {
        if (visited.has(block.id)) return null;
        const sugar = mdt ? mdt.statement(block, depth) : null;
        if (sugar !== null) return sugar;
        if (block.opcode === 'control_switch') return switchStatement(block, depth);
        const spec = standardSpec(block);
        if (!spec) return null;
        const opcode = block.opcode;
        const slotP = (name: string, slot: Slot = {}): Printed => {
            const input = block.inputs[name];
            return input ? valueP(input.block ?? null, depth + 1, spec.inputs[name]?.shadowOpcode, slot) :
                {text: 'null', prec: PRIMARY};
        };
        const stackId = (name: string): string | null => block.inputs[name]?.block ?? null;
        const listOfBlock = (): string | null => {
            const name = block.fields.LIST && !block.inputs.LIST ? variableField(block, 'LIST') : null;
            return name && !parameterIdentifiers().has(name) ? name : null;
        };
        switch (opcode) {
        case 'control_if':
        case 'control_if_else': {
            if (!ifShape(block)) return null;
            let text = '';
            // else if 链上里面的每一级是另一块积木：各自的范围从它的 if 起、到整条链结束（和解析器给的节点范围一样）
            let closing = '';
            for (let current = block, first = true, rung = 0; ; rung++) {
                visited.add(current.id);
                const condition = current.inputs.CONDITION ?
                    valueP(current.inputs.CONDITION.block ?? null, depth + 1, undefined, {boolean: true}) :
                    {text: 'null', prec: PRIMARY};
                if (!first && marks) {
                    marked.push({kind: 'statement', id: current.id});
                    text += ` else ${marks.open}${(marked.length - 1).toString(36)}${marks.split}`;
                    closing += marks.close;
                } else if (!first) text += ' else ';
                text += `if (${condition.text}) ${jsBraces(current.inputs.SUBSTACK.block ?? null, depth)}`;
                if (current.opcode === 'control_if') return text + closing;
                const elseId = current.inputs.SUBSTACK2.block ?? null;
                const inner = elseId ? blocks[elseId] : undefined;
                // 否则槽里只有一个 if / if-else（没有兄弟积木、没有附着的注释）：写成 else if
                // 太长的 else if 链解析时每一级都是一层嵌套：超过 MAX_ELSE_IF 级就改写成嵌套的 else { if }，深度由打印深度上限把关
                if (inner && ifShape(inner) && !inner.next && !visited.has(inner.id) && !hasComment(inner) && rung < MAX_ELSE_IF) {
                    current = inner;
                    first = false;
                    continue;
                }
                return `${text} else ${jsBraces(elseId, depth)}${closing}`;
            }
        }
        case 'control_forever':
            // 循环体里有 break 的 while (true) 读回来是 while，不是 forever：这样的 forever 保持积木式
            if (!block.inputs.SUBSTACK || containsBreak(stackId('SUBSTACK'))) return null;
            visited.add(block.id);
            return `while (true) ${jsBraces(stackId('SUBSTACK'), depth, true)}`;
        case 'control_while': {
            // while (true) 读回来是 forever（循环体里有 break 才是 while）：条件恰好是 true 的 while 要看循环体
            if (!block.inputs.SUBSTACK) return null;
            if (isBooleanLiteral(block.inputs.CONDITION) === true && !containsBreak(stackId('SUBSTACK'))) return null;
            visited.add(block.id);
            const condition = slotP('CONDITION', {boolean: true});
            return `while (${condition.text}) ${jsBraces(stackId('SUBSTACK'), depth, true)}`;
        }
        case 'control_for_each': {
            if (!block.inputs.SUBSTACK || !block.fields.VARIABLE || block.inputs.VARIABLE) return null;
            const counter = variableField(block, 'VARIABLE');
            if (!counter || parameterIdentifiers().has(counter)) return null;
            visited.add(block.id);
            const limit = slotP('VALUE', {bare: true});
            return `for (let ${counter} = 1; ${counter} <= ${wrap(limit, 11)}; ${counter}++) ` +
                jsBraces(stackId('SUBSTACK'), depth, true);
        }
        case 'control_break':
        case 'control_continue':
            // 箭头函数里写不了 break / continue；只有最近的循环是 JS 语句时才能写
            if (!inJsLoop) return null;
            visited.add(block.id);
            return opcode === 'control_break' ? 'break;' : 'continue;';
        case 'procedures_return':
            // return 语句只能写在 define 体里；孤立的 procedures_return 积木（停止脚本）写成块式调用
            if (!inDefine) return null;
            visited.add(block.id);
            return block.inputs.RETURN ? `return ${slotP('RETURN', {boolean: 'return'}).text};` : 'return;';
        case 'data_setvariableto':
        case 'data_changevariableby': {
            if (!block.fields.VARIABLE || block.inputs.VARIABLE) return null;
            const name = variableField(block, 'VARIABLE');
            if (!name || parameterIdentifiers().has(name)) return null;
            visited.add(block.id);
            const printed = slotP('VALUE', {bare: true});
            if (opcode === 'data_setvariableto') return `${name} = ${printed.text};`;
            // `x += "a"` 读回来是字符串拼接，不是「增加」：写成积木式
            if (printed.str) return `data.change(${name}, ${printed.text});`;
            if (printed.negated !== undefined) return `${name} -= ${printed.negated};`;
            if (/^-\d/.test(printed.text) && isNumberText(printed.text)) return `${name} -= ${printed.text.slice(1)};`;
            return `${name} += ${printed.text};`;
        }
        case 'data_addtolist':
        case 'data_insertatlist':
        case 'data_deleteoflist':
        case 'data_deletealloflist':
        case 'data_replaceitemoflist': {
            const list = listOfBlock();
            if (!list) return null;
            visited.add(block.id);
            if (opcode === 'data_addtolist') return `${list}.push(${slotP('ITEM', {bare: true}).text});`;
            if (opcode === 'data_insertatlist') {
                return `${list}.insert(${slotP('INDEX').text}, ${slotP('ITEM', {bare: true}).text});`;
            }
            if (opcode === 'data_deleteoflist') return `${list}.remove(${slotP('INDEX').text});`;
            if (opcode === 'data_deletealloflist') return `${list}.clear();`;
            return `${list}[${slotP('INDEX').text}] = ${slotP('ITEM', {bare: true}).text};`;
        }
        default: return null;
        }
    };

    /** 箭头函数 () => { ... } 的函数体：里面写不了 break / continue（最近的循环不再是 JS 语句） */
    const callbackBody = (id: string | null, depth: number): string => {
        const saved = inJsLoop;
        inJsLoop = false;
        try { return stack(id, depth + 1); } finally { inJsLoop = saved; }
    };
    /** 打印回调时被引用到的形参标识符（for...of 靠它决定要不要写「键」） */
    let aliasUse = new Set<string>();
    interface CallbackPlan {
        block: VmBlock;
        spec: BlockSpec;
        layout: NonNullable<ReturnType<typeof callbackLayout>>;
        slots: Array<{kind: 'r' | 'h'; key: string; base: string; child: VmBlock}>;
    }
    /**
     * 这块积木能不能写成带形参的回调（只看形状，不碰 visited）：每个参数槽里都是标准影子（可再生 reporter 本身 / 默认名的椭圆）、
     * 回调体输入在。返回计划，由 printCallback 打印；null 就不能。
     */
    const planCallback = (block: VmBlock): CallbackPlan | null => {
        const spec = schema[block.opcode];
        const layout = callbackLayout(spec);
        // Callback aliases bind in schema parameter order. Named extension output must retain
        // the real parameter slots, not replace them with an order-dependent arrow signature.
        if (!spec || !layout || (options.namedExtensions && spec.extension) || !standardSpec(block)) return null;
        const slots: CallbackPlan['slots'] = [];
        for (const name of layout.slots) {
            const input = block.inputs[name];
            const child = input?.block ? blocks[input.block] : undefined;
            if (!child || input.block !== input.shadow || !child.shadow || Object.keys(child.inputs).length ||
                meaningfulMutation(child) || visited.has(child.id)) return null;
            const expected = callbackParamName(block.opcode, name, spec);
            // 形参名写不成标识符（带空格 / 连字符 / 数字开头 / 空串 / 保留字）：加数字后缀也不会变合法，写成位置参数的块式
            if (!validateName(expected)) return null;
            if (spec.inputs[name].binder) {
                if (child.opcode !== spec.inputs[name].shadowOpcode || Object.keys(child.fields).length) return null;
                slots.push({kind: 'r', key: child.opcode, base: expected, child});
            } else {
                if (child.opcode !== 'ccw_hat_parameter' || Object.keys(child.fields).join() !== 'VALUE' ||
                    child.fields.VALUE.value !== expected) return null;
                slots.push({kind: 'h', key: expected, base: expected, child});
            }
        }
        const body = block.inputs[layout.body];
        if (!body || (layout.kind === 'branch' && body.block && blocks[body.block]?.shadow)) return null;
        return {block, spec, layout, slots};
    };
    /**
     * 打印计划好的回调：选形参名（槽的默认名，重名加数字），形参进入作用域，打印回调体，再退出。
     * body：分支是 `{ ... }`（loop：体里的 break / continue 写成语句，给 for...of 用），lambda 是表达式。
     */
    const printCallback = (plan: CallbackPlan, depth: number, options: {loop?: boolean;
        expression?: (id: string | null, depth: number) => string} = {}): {aliases: string[]; body: string; used: Set<string>} => {
        const {block, spec, layout} = plan;
        const chosen: string[] = [];
        const active = new Set([...activeHatNames.values(), ...activeBinderNames.values()]);
        for (const info of plan.slots) {
            let alias = info.base;
            // 上限兜底：base 已由 planCallback 保证是合法标识符，加数字一定能避开重名；万一不是也不死循环
            for (let n = 2; n < 10000 && (!validateName(alias) || usedNames.has(alias) || reserved.has(alias) || aliasBlocked().has(alias) ||
                parameterIdentifiers().has(alias) || mouthScopes.some(scope => [...scope.values()].includes(alias)) ||
                active.has(alias) || chosen.includes(alias)); n++) alias = `${info.base}${n}`;
            chosen.push(alias);
        }
        const savedHat = activeHatNames;
        const savedBinder = activeBinderNames;
        const savedUse = aliasUse;
        activeHatNames = new Map(savedHat);
        activeBinderNames = new Map(savedBinder);
        aliasUse = new Set();
        const added = chosen.filter(alias => !usedNames.has(alias));
        added.forEach(alias => usedNames.add(alias));
        plan.slots.forEach((info, index) => {
            (info.kind === 'r' ? activeBinderNames : activeHatNames).set(info.key, chosen[index]);
            visited.add(info.child.id);
        });
        const input = block.inputs[layout.body];
        let text: string;
        try {
            if (layout.kind === 'branch') text = jsBraces(input.block ?? null, depth, options.loop ?? false);
            else {
                const expression = options.expression ? options.expression(input.block ?? null, depth + 1) :
                    valueP(input.block ?? null, depth + 1, spec.inputs[layout.body].shadowOpcode,
                        {boolean: spec.inputs[layout.body].type === 'boolean'}).text;
                text = expression.startsWith('{') ? `(${expression})` : expression;
            }
        } finally {
            activeHatNames = savedHat;
            activeBinderNames = savedBinder;
            added.forEach(alias => usedNames.delete(alias));
        }
        const used = aliasUse;
        used.forEach(alias => savedUse.add(alias));
        aliasUse = savedUse;
        return {aliases: chosen, body: text, used};
    };
    /** 控制和数学里的短名字（control.repeat → repeat）；形参同名时用长名 */
    const BARE_NAMES = dict({control_repeat: 'repeat', control_repeat_until: 'repeatUntil',
        control_wait: 'wait', control_wait_until: 'waitUntil', control_stop: 'stop', operator_random: 'random'});
    const stack = (id: string | null, depth: number): string => {
        if (depth > PRINT_MAX_DEPTH) throw new DslTooDeepError(PRINT_MAX_DEPTH);
        const lines: string[] = [];
        const seen = new Set<string>();
        for (let current = id; current && blocks[current] && !seen.has(current); current = blocks[current].next ?? null) {
            seen.add(current);
            const block = blocks[current];
            const note = commentOf(block);
            if (note) lines.push(`${indentation(depth)}${encodeComment(String(note.text ?? ''), indentation(depth))}`);
            const text = js ? jsStatement(block, depth) : null;
            lines.push(`${indentation(depth)}${markStatement(block.id, text ?? `${render(block, depth)};`)}`);
            if (block.topLevel && schema[block.opcode]?.shape === 'hat') break;
        }
        return lines.join('\n');
    };
    const render = (block: VmBlock, depth: number): string => {
        if (visited.has(block.id)) {
            shared.add(block.id);
            return '_';
        }
        visited.add(block.id);
        if (block.opcode === 'procedures_definition') {
            const prototype = blocks[block.inputs.custom_block?.block ?? ''];
            if (prototype) visited.add(prototype.id);
            const mutation = prototype?.mutation;
            const names = parseArray(mutation?.argumentnames);
            /*
             * 参数名本身写得成标识符、且不和别的参数重名，就直接当形参名；否则形参叫 argN，真名写进模板
             * （`%s[number or text]`），编译器按模板里的名字建参数。
             */
            const plainName = (name: string, n: number): boolean => plainParameter(name, n, names, validateName);
            const parameters = parameterIdentifierList(names, validateName);
            let index = 0;
            const template = String(mutation?.proccode ?? '').replace(/%[snbcp]/g, match => {
                const n = index++;
                const name = names[n];
                return name !== undefined && !plainName(name, n) && !name.includes(']') ? `${match}[${name}]` : match;
            });
            const previousBranches = activeBranchNames;
            const previousParameters = activeParameterNames;
            activeBranchNames = new Set(parameters.filter((_, index) =>
                [...String(mutation?.proccode ?? '').matchAll(/%([snbcp])/g)][index]?.[1] === 'c'));
            // 定义体里的参数积木只记着参数名：同名时取第一个（VM 也是按名字找的）
            activeParameterNames = new Map();
            names.forEach((name, n) => { if (!activeParameterNames.has(name)) activeParameterNames.set(name, parameters[n]); });
            const previousInDefine = inDefine;
            const previousBranchIds = defineBranchIds;
            const previousMouths = mouthScopes;
            inDefine = true;
            defineBranchIds = new Map();
            mouthScopes = [];
            {
                const ids = parseArray(mutation?.argumentids);
                const types = [...String(mutation?.proccode ?? '').matchAll(/%([snbcp])/g)].map(match => match[1]);
                ids.forEach((id, n) => { if (types[n] === 'p') defineBranchIds.set(id, parameters[n]); });
            }
            let body: string;
            try { body = callbackBody(block.next ?? null, depth); } finally {
                inDefine = previousInDefine;
                defineBranchIds = previousBranchIds;
                mouthScopes = previousMouths;
            }
            activeBranchNames = previousBranches;
            activeParameterNames = previousParameters;
            return `define(${scalar(template)}, (${parameters.join(', ')}) => {${body ? `\n${body}\n${indentation(depth)}` : ''}})`;
        }
        if (block.opcode === 'procedures_call' || block.opcode === 'procedures_call_with_return') {
            const code = String(block.mutation?.proccode ?? '');
            const ids = parseArray(block.mutation?.argumentids);
            const types = [...code.matchAll(/%([snbcp])/g)].map(match => match[1]);
            const menus = parseMenus(block.mutation?.argumentoptions);
            const args = ids.map((id, index) => {
                // 和编译器的 procedureShadows 同一条：带下拉的参数是下拉框，颜色参数是调色板，%n 数字框，其余文字框
                const kind = argumentKind(menus[index]);
                const expected = kind === 'menu' ? 'procedures_dropdown_arg' : kind === 'colour' ? 'colour_picker' :
                    types[index] === 'n' ? 'math_number' : types[index] === 'b' ? undefined : 'text';
                // 调用上根本没有这个参数的输入（老作品里常见）写 null，和空着的 _ 分开
                if (types[index] !== 'c') {
                    return block.inputs[id] ? valueP(block.inputs[id].block ?? null, depth, expected, {check: types[index] === 'b'}).text : 'null';
                }
                const mouth = block.inputs[`SUBSTACK${id}`]?.block ?? null;
                // 这个口的积木堆参数：口里用到了其中的椭圆，就把它们写成回调形参，口里的椭圆写成形参名
                const owned = types.flatMap((type, at) => type === 'p' && branchOwner(types, at) === index ? [at] : []);
                const usedIds = owned.length ? branchReportersIn(mouth) : new Set<string>();
                const scope = new Map<string, string>();
                let aliases: string[] = [];
                if (owned.some(at => usedIds.has(String(ids[at])))) {
                    const taken = new Set<string>(aliasBlocked());
                    // 口里引用到的外层参数（define 的、外层口的）不能被这里的形参遮住
                    for (const used of usedIds) {
                        const outer = [...mouthScopes].reverse().map(item => item.get(used)).find(Boolean) ?? defineBranchIds.get(used);
                        if (outer) taken.add(outer);
                    }
                    for (const outer of outerParametersIn(mouth, new Set(owned.map(at => String(ids[at]))))) taken.add(outer);
                    aliases = owned.map((at, k) => {
                        const real = branchParameterNames.get(String(ids[at])) ?? '';
                        let alias = validName(real) && real !== '_' && !taken.has(real) ? real : `arg${k + 1}`;
                        for (let n = k + 1; taken.has(alias); n++) alias = `arg${n}`;
                        taken.add(alias);
                        scope.set(String(ids[at]), alias);
                        return alias;
                    });
                }
                mouthScopes = [...mouthScopes, scope];
                let body: string;
                try { body = callbackBody(mouth, depth); } finally { mouthScopes = mouthScopes.slice(0, -1); }
                return `(${aliases.join(', ')}) => {${body ? `\n${body}\n${indentation(depth)}` : ''}}`;
            });
            return `call[${scalar(code)}](${guardFirst(args).join(', ')})`;
        }
        if (block.opcode === 'procedures_run_branch') {
            const name = String(block.fields.VALUE?.value ?? '');
            const identifier = activeParameterNames.get(name) ?? name;
            if (activeBranchNames.has(identifier)) {
                // 积木堆参数：这个口的每个参数在「执行」上各有一格（按参数 id 命名），写进 body(...) 的参数里
                const runnerIds = parseArray(block.mutation?.argumentids);
                const extra = runnerIds.length ? runnerIds : Object.keys(block.inputs ?? {});
                if (!extra.length) return `${identifier}()`;
                const values = extra.map(key => block.inputs[key] ? valueP(block.inputs[key].block ?? null, depth + 1, 'text').text : 'null');
                return `${identifier}(${values.join(', ')})`;
            }
        }
        const dynamic = schema[block.opcode] && dynamicShape(block.opcode, schema[block.opcode], [], block);
        let spec = dynamic?.spec ?? schema[block.opcode];
        // 动态扩展积木的变体（GandiPython）：按这块自己的 blockInfo 取签名，生成的积木写回 METHOD / FILE，
        // 编回来时才能挑回同一个变体
        let variantSelectors: string[] = [];
        let removedArguments = new Set<string>();
        const addedArguments = new Map<string, string>();
        const variants = schema[block.opcode]?.dynamicVariants;
        const instanceInfo = variants?.length ? blockInfoOf(block) : null;
        if (variants?.length && instanceInfo) {
            const known = variants.find(variant => sameVariant(variant.blockInfo, instanceInfo));
            spec = known ? variantSpec(schema[block.opcode], known) : specFromBlockInfo(schema[block.opcode], instanceInfo);
            // 同一个函数删掉的参数：当前签名里已经没有，编回来时也会从这块上移除
            if (known && !sameVariantSignature(known.blockInfo, instanceInfo)) {
                const current = spec;
                removedArguments = new Set(Object.keys(instanceInfo.arguments ?? {})
                    .filter(name => !current.inputs[name] && !current.fields[name]));
                // 新增的参数打印出默认值，编回来时积木上会补这个槽
                for (const name of addedVariantParameters(block, current)) {
                    const value = variantDefault(current, name, schema);
                    if (value === null) {
                        addedArguments.set(name, current.inputs[name]?.type === 'stack' ? '() => {}' : '_');
                    } else if (typeof value === 'boolean') {
                        addedArguments.set(name, scalar(current.inputs[name] ? String(value) : value));
                    } else {
                        addedArguments.set(name, scalar(value));
                    }
                }
            }
            const method = methodNameOf(instanceInfo);
            if (method !== undefined) {
                const file = typeof instanceInfo.extra?.FILE === 'string' ? instanceInfo.extra.FILE : undefined;
                variantSelectors = [`METHOD: ${scalar(method)}`, ...(file !== undefined ? [`FILE: ${scalar(file)}`] : [])];
            }
        }
        if (!spec) {
            missing.set(block.opcode, (missing.get(block.opcode) ?? 0) + 1);
            // 继续往下走，把这块下面的积木也查一遍：一次报全所有缺的积木，不用改一个再撞下一个
            for (const input of Object.values(block.inputs)) {
                if (input.block && blocks[input.block] && !blocks[input.block].shadow) value(input.block, depth + 1);
                if (input.block && blocks[input.block]?.next) stack(blocks[input.block].next ?? null, depth + 1);
            }
            return '_';
        }
        const names = spec?.parameters ?? [...Object.keys(block.fields), ...Object.keys(block.inputs)];
        const actual = [...Object.keys(block.fields), ...Object.keys(block.inputs)].filter(name => !removedArguments.has(name));
        const groups = dynamic && schema[block.opcode] ? variadicOf(block.opcode, schema[block.opcode]) ?? [] : [];
        if (dynamic?.mutation) {
            // An empty added slot still carries the shape; print one null anchor if needed.
            groups.forEach((group, index) => {
                const count = dynamic.counts[index];
                const last = [...group.slots].reverse().find(slot => slot.kind === 'input');
                const anchor = last && count >= firstDynamic(group) ? slotName(last, count) : undefined;
                if (anchor && !actual.includes(anchor)) actual.push(anchor);
            });
        }
        const namedExtension = !!(options.namedExtensions && spec.extension);
        const positional = !!spec && !namedExtension && !variantSelectors.length &&
            !dynamic?.mutation && actual.every(name => names.includes(name)) &&
            !actual.some(name => block.fields[name] && block.inputs[name]);
        const slot = (name: string): string => {
            if (addedArguments.has(name)) return addedArguments.get(name)!;
            if (block.fields[name]) return variableField(block, name) ?? scalar(block.fields[name].value);
            const input = block.inputs[name];
            if (!input) return 'null';
            if (spec?.inputs[name]?.type === 'stack' || name.startsWith('SUBSTACK')) {
                const body = callbackBody(input?.block ?? null, depth);
                return `() => {${body ? `\n${body}\n${indentation(depth)}` : ''}}`;
            }
            return valueP(input?.block ?? null, depth + 1, spec?.inputs[name]?.shadowOpcode,
                {boolean: spec?.inputs[name]?.type === 'boolean'}).text;
        };
        const alias = js ? BARE_NAMES[block.opcode] : undefined;
        const opcode = alias && !parameterIdentifiers().has(alias) ? alias : block.opcode === 'data_setvariableto' ? 'data.set' :
            block.opcode === 'data_changevariableby' ? 'data.change' :
                block.opcode.startsWith('event_when') ? `when.${block.opcode.slice(10)}` :
                    displayOpcode(block.opcode, spec?.category);
        if (opcode.startsWith('block(')) {
            // 操作码写不成 `分类.名字`（带空格、符号）：DSL 里没有这块积木的写法
            missing.set(block.opcode, (missing.get(block.opcode) ?? 0) + 1);
            return '_';
        }
        const callback = block.topLevel && spec?.shape === 'hat';
        const callbackText = (aliases?: Map<string, string>): string => {
            const previous = activeHatNames;
            if (aliases) activeHatNames = aliases;
            try {
                const body = callbackBody(block.next ?? null, depth);
                const params = aliases ? [...new Set(aliases.values())].join(', ') : '';
                return `(${params}) => {${body ? `\n${body}\n${indentation(depth)}` : ''}}`;
            } finally { activeHatNames = previous; }
        };
        /*
         * 可变输入组 / hat 参数的写法（和 compiler.ts 的 structureCall 同一份规则）：
         *  - 固定参数照常位置写，后面接每个可变组：一个槽的组写成数组 [a, b]；`键 = 值` 这样两个输入的组写成对象
         *    {键: 值}（键都是文字、不重名、写得成属性名时），否则写成 [[键, 值], ...]；
         *  - hat 参数椭圆写成回调的形参 (a, b) => {...}（名字写得成标识符、不和变量重名时），否则写成字符串
         *    位置参数 / 数组，体内引用保留 ccw.hat_parameter("x")。
         * 槽数记在 mutation 上：mutation 正好是这些槽数该有的样子才写紧凑形式；否则退回具名槽 {KEY1: ..}，编译回来不动 mutation。
         */
        const groupText = (group: VariadicGroup, count: number, hasFixed: boolean): string => {
            const units = Array.from({length: count}, (_, index) => index + 1);
            const cell = (slotDef: VariadicSlot, unit: number): string => {
                const input = block.inputs[slotName(slotDef, unit)];
                if (!input) return 'null';
                if (slotDef.kind === 'branch') {
                    const body = callbackBody(input.block ?? null, depth);
                    return `() => {${body ? `\n${body}\n${indentation(depth)}` : ''}}`;
                }
                return valueP(input.block ?? null, depth + 1, slotDef.shadowOpcode, {boolean: slotDef.type === 'boolean'}).text;
            };
            if (group.slots.length === 1) return `[${units.map(unit => cell(group.slots[0], unit)).join(', ')}]`;
            const [first, second] = group.slots;
            // 对象写法 {键: 值}：键是文字影子、写得成属性名、不重名；数字样的键会被 JS 对象重新排序，不用
            const keys = hasFixed && group.slots.length === 2 && group.slots.every(item => item.kind === 'input') &&
                (first.shadowOpcode ?? 'text') === 'text' ? units.map(unit => {
                    const input = block.inputs[slotName(first, unit)];
                    const child = input?.block ? blocks[input.block] : undefined;
                    const key = child?.fields.TEXT?.value;
                    return child && input.block === input.shadow && child.opcode === 'text' && child.shadow &&
                        !visited.has(child.id) && Object.keys(child.fields).join() === 'TEXT' &&
                        !Object.keys(child.inputs).length && !meaningfulMutation(child) && typeof key === 'string' &&
                        !/^(?:0|[1-9]\d*)$/.test(key) && !OBJECT_KEY_BLOCKED.has(key) && !key.startsWith('$field_') ?
                        {child, key} : null;
                }) : null;
            if (keys && keys.every(item => item !== null) && new Set(keys.map(item => item!.key)).size === keys.length) {
                return `{${keys.length ? ' ' : ''}${units.map((unit, index) => {
                    visited.add(keys[index]!.child.id);
                    const key = keys[index]!.key;
                    return `${validateName(key) ? key : scalar(key)}: ${cell(second, unit)}`;
                }).join(', ')}${keys.length ? ' ' : ''}}`;
            }
            return `[${units.map(unit => `[${group.slots.map(item => cell(item, unit)).join(', ')}]`).join(', ')}]`;
        };
        /*
         * 非 hat 积木上的回调（和 compiler.ts 的 structureCallback 同一份规则）：参数槽都是标准的影子、回调体输入在，才写成
         * `ext.block(固定参数..., (形参...) => { ... })` / `(形参...) => 表达式`；否则退回位置参数：参数槽里的标准影子写成它自己的
         * 调用（`ext.forEachKey()`），编译器认回影子。
         */
        const plan = positional && !dynamic?.error ? planCallback(block) : null;
        if (plan) {
            const fixedParts = plan.layout.fixed.map(name => slot(name));
            const parts = printCallback(plan, depth);
            return `${opcode}(${guardFirst([...fixedParts, `(${parts.aliases.join(', ')}) => ${parts.body}`]).join(', ')})`;
        }
        const base = schema[block.opcode];
        const layout = hatLayout(base);
        const compactGroups = base?.variadic?.some(group => group.compact) ?? false;
        // Hat arrows are synthetic (the body is next, not an input). Keep their
        // signature empty and print every oval explicitly to avoid localized binding order.
        if (base && !namedExtension &&
            !dynamic?.error && (compactGroups || layout) && !(compactGroups && !(dynamic?.declared &&
            mutationMatches(block, dynamic.mutation))) && actual.every(name => names.includes(name)) &&
            !actual.some(name => block.fields[name] && block.inputs[name])) {
            const all = base.variadic ?? [];
            const staticNames = base.parameters ?? [];
            // hat 参数椭圆：每个槽必须是标准的椭圆影子，才能写成形参
            const hatName = (slotInput: string, expectedName: string | null): string | null => {
                const input = block.inputs[slotInput];
                const shadow = input?.block ? blocks[input.block] : undefined;
                if (!input || !shadow || input.block !== input.shadow || shadow.opcode !== 'ccw_hat_parameter' ||
                    !shadow.shadow || Object.keys(shadow.fields).join() !== 'VALUE' || Object.keys(shadow.inputs).length ||
                    meaningfulMutation(shadow) || visited.has(shadow.id)) return null;
                const name = shadow.fields.VALUE.value;
                return typeof name === 'string' && (expectedName === null || name === expectedName) ? name : null;
            };
            let hatAliases: Map<string, string> | null = null;
            if (callback && layout) {
                const names2: Array<string | null> = [];
                layout.statics.forEach(staticSlot => {
                    names2.push(hatName(staticSlot, hatParamDefault(block.opcode, staticSlot, base)));
                });
                layout.groups.forEach(groupIndex => {
                    const group = all[groupIndex];
                    const slotDef = group.slots[0];
                    for (let unit = 1; unit <= (dynamic?.counts[groupIndex] ?? 0); unit++) {
                        const expectedName = group.rename ? null : String(slotDef.defaults?.[unit - 1] ?? slotName(slotDef, unit));
                        names2.push(hatName(slotName(slotDef, unit), expectedName));
                    }
                });
                const unique = new Set(names2);
                const clean = names2.every(name => name !== null && validateName(name) && !aliasBlocked().has(name) &&
                    !usedNames.has(name) && !reserved.has(name)) && unique.size === names2.length;
                if (clean) {
                    hatAliases = new Map(names2.map(name => [name as string, name as string]));
                    for (const name of names2) { usedNames.add(name as string); aliasLog.push(name as string); }
                }
            }
            const fixedNames = hatAliases && layout ? layout.fixed : staticNames;
            const parts = fixedNames.map(name => slot(name));
            for (const [groupIndex, group] of all.entries()) {
                if (!group.compact) continue;
                const count = dynamic?.counts[groupIndex] ?? 0;
                if (hatAliases && layout?.groups.includes(groupIndex)) {
                    for (let unit = 1; unit <= count; unit++) visited.add(block.inputs[slotName(group.slots[0], unit)].block as string);
                    continue;
                }
                if (isActorGroup(group) || isShaderVector(block.opcode, group)) {
                    for (let unit = 1; unit <= count; unit++) parts.push(slot(slotName(group.slots[0], unit)));
                } else parts.push(groupText(group, count, fixedNames.length > 0));
            }
            if (hatAliases && layout) {
                for (const name of layout.statics) visited.add(block.inputs[name].block as string);
            }
            if (callback) parts.push(callbackText(hatAliases ?? undefined));
            return `${opcode}(${guardFirst(parts).join(', ')})`;
        }
        // 扩展后来给积木加的下拉，以前存的积木上没有：排在最后的就不写，编译时没写的字段原样留着
        const added = [...addedArguments.keys()].filter(name => !actual.includes(name));
        const written = positional ? [...names] : !added.length ? actual : [
            ...actual.filter(name => block.fields[name]), ...added.filter(name => !spec!.inputs[name]),
            ...actual.filter(name => !block.fields[name]), ...added.filter(name => spec!.inputs[name])
        ];
        while (positional && written.length && spec.fields[written[written.length - 1]] && !block.fields[written[written.length - 1]] &&
            !block.inputs[written[written.length - 1]]) written.pop();
        const args = [...variantSelectors, ...written.filter(name => !variantSelectors.length ||
            (name !== 'METHOD' && name !== 'FILE')).map(name => positional ? slot(name) :
            `${validateName(name) ? name : scalar(name)}: ${slot(name)}`)];
        const callbackRaw = callback ? callbackText() : null;
        // 回调不能塞进 `{...}` 里：具名写法写成 call({...}, () => {...})（parser 认第二个参数）
        if (positional) return `${opcode}(${guardFirst([...args, ...(callbackRaw ? [callbackRaw] : [])]).join(', ')})`;
        return `${opcode}(${args.length ? `{ ${args.join(', ')} }` : '{}'}${callbackRaw ? `, ${callbackRaw}` : ''})`;
    };
    const positions = options.positions !== false;
    /** 脚本 → 它所在的代码框（一段脚本只认第一个把它列进去的框；单独打印几段脚本时不套框） */
    const frameOfRoot = new Map<string, FrameTable[string]>();
    if (!only) {
        for (const frame of Object.values(frames)) for (const id of frame.blocks ?? []) if (!frameOfRoot.has(id)) frameOfRoot.set(id, frame);
    }
    // 先后和编译器认脚本用的是同一个函数（scriptOrder）：没写位置、没写 @id 的文本靠这个先后认回原脚本
    // Stable sort starts in table enumeration order, just like scriptOrder:
    // equal coordinates must not start in the caller's requested-ID order.
    const roots = only ? selectedRoots.filter(root => !selectedReferences.has(root.id))
        .sort((a, b) => (a.y ?? 0) - (b.y ?? 0) || (a.x ?? 0) - (b.x ?? 0)) : scriptOrder(blocks, frames);
    const aliasesBeforeOf = new Map<string, number>();
    const scripts = roots.map(root => {
        const frame = frameOfRoot.get(root.id);
        const directives: string[] = [];
        if (options.anchors) directives.push(`@id(${scalar(root.id)})`);
        if (positions && root.x !== undefined && root.y !== undefined) directives.push(`@at(${coordinate(root.x - (frame?.x ?? 0))}, ${coordinate(root.y - (frame?.y ?? 0))})`);
        if (root.opcode === 'procedures_definition') {
            const prototype = blocks[root.inputs.custom_block?.block ?? ''];
            if (prototype?.mutation?.warp === true || prototype?.mutation?.warp === 'true') directives.push('@warp');
            if (prototype?.mutation?.async === true || prototype?.mutation?.async === 'true') directives.push('@async');
            if (prototype?.mutation?.blocklayout) {
                const ids = parseArray(prototype.mutation.argumentids);
                const layout = readProcedureLayout(prototype.mutation.blocklayout, ids);
                if (layout) {
                    const formal = parameterIdentifierList(parseArray(prototype.mutation.argumentnames), validateName);
                    for (const {before, label} of layout.rows) {
                        const name = formal[ids.indexOf(before)];
                        if (name) directives.push(`@row(${name}${label ? ', ' + JSON.stringify(label) : ''})`);
                    }
                    if (layout.collapsed && directives.some(d => d.startsWith('@row('))) directives.push('@foldRows');
                }
            }
            // 每次读取时重新计算的参数：@lazy(形参, ...)，形参名和下面 define 的箭头函数一致
            {
                let options: unknown = null;
                try { options = JSON.parse(String(prototype?.mutation?.argumentoptions ?? 'null')); } catch { options = null; }
                if (Array.isArray(options) && options.some(isLazyArgument)) {
                    const formal = parameterIdentifierList(parseArray(prototype?.mutation?.argumentnames), validateName);
                    const types = [...String(prototype?.mutation?.proccode ?? '').matchAll(/%([snbcp])/g)].map(match => match[1]);
                    const lazy = formal.filter((_, index) => types[index] !== 'c' && isLazyArgument(options[index]));
                    if (lazy.length) directives.push(`@lazy(${lazy.join(', ')})`);
                }
                // 下拉菜单 @menu(形参, [...])、颜色参数 @colour(形参)：不写出来 AI 就看不到，改一遍还会把它们弄丢
                if (Array.isArray(options) && options.some(item => argumentKind(item) !== 'plain')) {
                    const formal = parameterIdentifierList(parseArray(prototype?.mutation?.argumentnames), validateName);
                    const types = [...String(prototype?.mutation?.proccode ?? '').matchAll(/%([snbcp])/g)].map(match => match[1]);
                    const colours: string[] = [];
                    formal.forEach((name, index) => {
                        if (types[index] === 'b' || types[index] === 'c' || !name) return;
                        const kind = argumentKind(options[index]);
                        if (kind === 'menu') {
                            directives.push(`@menu(${name}, [${(options[index] as unknown[]).map(item => JSON.stringify(String(item))).join(', ')}])`);
                        } else if (kind === 'colour') colours.push(name);
                    });
                    if (colours.length) directives.push(`@colour(${colours.join(', ')})`);
                }
            }
            if (prototype?.mutation?.isglobal === true || prototype?.mutation?.isglobal === 'true') directives.push('@global');
            const mutation = prototype?.mutation;
            const returntype = mutation?.returntype ??
                ((mutation?.isreporter === true || mutation?.isreporter === 'true') ? 'string' : 'none');
            if (returntype !== 'none') directives.push(returntype === 'boolean' ? '@boolean' : '@reporter');
        }
        if (root.collapsed) directives.push('@collapsed');
        // 这一段自己的问题（缺的积木、被两处引用的积木）：整页不因为一段写不出来就全部作废
        const missingBefore = new Map(missing);
        const sharedBefore = new Set(shared);
        aliasesBeforeOf.set(root.id, aliasLog.length);
        let script: string;
        let tooDeep = false;
        const marksBefore = marked.length;
        try { script = stack(root.id, 0); } catch (error) {
            // 只出文本时照旧整份报错；要分段时这一段单独记下，别的段照常
            if (!track || !(error instanceof DslTooDeepError)) throw error;
            tooDeep = true;
            marked.length = marksBefore;
            script = '_;';
        }
        const lacking = [...missing].filter(([opcode, count]) => count !== (missingBefore.get(opcode) ?? 0)).map(([opcode]) => opcode);
        const twice = [...shared].filter(id => !sharedBefore.has(id));
        return {root, frame, text: mark('script', root.id, `${directives.length ? `${directives.join(' ')}\n` : ''}${script}`),
            problems: lacking.length || twice.length || tooDeep ? {missing: lacking, shared: twice, ...(tooDeep ? {tooDeep: true} : {})} : undefined};
    });
    const problemsOf = new Map<string, NonNullable<PrintedSegment['problems']>>();
    for (const entry of scripts) if (entry.problems) problemsOf.set(entry.root.id, entry.problems);
    const grouped: string[] = [];
    const emitted = new Set<string>();
    for (const entry of scripts) {
        if (!entry.frame) { grouped.push(entry.text); continue; }
        if (emitted.has(entry.frame.id)) continue;
        emitted.add(entry.frame.id);
        const body = scripts.filter(script => script.frame?.id === entry.frame!.id)
            .map(script => script.text.split('\n').map(line => `    ${line}`).join('\n')).join('\n\n');
        const frameDirectives = positions ? [`@at(${coordinate(entry.frame.x)}, ${coordinate(entry.frame.y)})`,
            `@size(${coordinate(entry.frame.width)}, ${coordinate(entry.frame.height)})`] : [];
        if (entry.frame.color && entry.frame.color !== '45, 140, 255') {
            frameDirectives.push(`@color(${scalar(frameColor(entry.frame.color))})`);
        }
        if (entry.frame.locked) frameDirectives.push('@locked');
        if (entry.frame.collapsed) frameDirectives.push('@collapsed');
        grouped.push(mark('frame', entry.frame.id, `${frameDirectives.length ? `${frameDirectives.join(' ')}\n` : ''}` +
            `frame(${scalar(entry.frame.title)}, () => {\n${body}\n});`));
    }
    const ordered = ['stage', 'sprite', 'broadcast'].flatMap(scope => declarations.filter(item => item.scope === scope)
        .sort((a, b) => a.name.localeCompare(b.name)));
    const notes = only ? [] : Object.values(comments).filter(note => !note.blockId).map(note => mark('note', note.id,
        `@note(${scalar(note.x)}, ${scalar(note.y)}, ${scalar(note.width)}, ${scalar(note.height)}) ` +
        `comment(${scalar(note.text)});`));
    const declarationText = ordered.map(item => item.text).join('\n');
    const pieces = [declarationText ? mark('decl', null, declarationText) : '', ...grouped, ...notes].filter(Boolean);
    const joined = pieces.join('\n\n');
    if (marks) {
        // Each inserted range contributes exactly three marker characters. Any
        // additional occurrence must be actual emitted text (including nested
        // declaration values, comments, mutations, schema names and directives).
        const occurrences = joined.match(new RegExp(`[${marks.open}${marks.split}${marks.close}]`, 'g'));
        if ((occurrences?.length ?? 0) !== marked.length * 3) {
            const plain = printCore(blocks, comments, frames, schemaInput, context, options, track, null, prepared);
            const fresh = pickMarks([plain.text]);
            return fresh ? printCore(blocks, comments, frames, schemaInput, context, options, track, fresh, prepared) : plain;
        }
    }
    const stripped = marks ? stripMarks(joined, marks) : {text: joined, ranges: []};
    const body = stripped.text.trimEnd();
    const segments: PrintedSegment[] = [];
    const statements: PrintedStatement[] = [];
    for (const range of stripped.ranges) {
        const item = marked[range.mark];
        const start = Math.min(range.start, body.length);
        const end = Math.min(range.end, body.length);
        if (item.kind === 'statement') statements.push({id: item.id as string, start, end});
        else {
            const frame = item.kind === 'script' ? frameOfRoot.get(item.id as string) : undefined;
            const problems = item.kind === 'script' ? problemsOf.get(item.id as string) : undefined;
            segments.push({kind: item.kind, topId: item.id, start, end, ...(frame ? {frameId: frame.id} : {}),
                ...(item.kind === 'script' ? {aliasesBefore: aliasesBeforeOf.get(item.id as string) ?? 0} : {}), ...(problems ? {problems} : {})});
        }
    }
    segments.sort((a, b) => a.start - b.start || b.end - a.end);
    statements.sort((a, b) => a.start - b.start || b.end - a.end);
    return {text: body + (pieces.length ? '\n' : ''), segments, statements,
        identifiers: Object.fromEntries(declared), aliases: aliasLog,
        declarations: ordered.map(item => ({id: item.id, identifier: item.identifier, text: item.text})),
        missing: [...missing].map(([opcode, count]) => ({opcode, extension: extensionOfOpcode(opcode, extensionIds), count})),
        shared: [...shared]};
};

/** The VM remains the source of IDs, mutations and variable values. The printed text has no hidden state trailer. */
export const printDsl = (blocks: BlockTable, _includeState = false, comments: CommentTable = {},
    frames: FrameTable = {}, schemaInput: Schema = coreSchema as Schema, context: PrintContext = {},
    options: PrintOptions = {}): string => {
    const result = printCore(blocks, comments, frames, schemaInput, context, options, false);
    if (result.missing.length || result.shared.length) throw new DslPrintError(result.missing, result.shared);
    return result.text;
};

/**
 * 打印并带上范围：每一段（声明区、脚本、代码框、游离注释）和每条语句在文本里的位置。文本和 printDsl 的一字不差。
 * 有积木写不出来时不抛错：看结果的 missing / shared 和各段的 problems。
 */
export const printDslWithRanges = (blocks: BlockTable, comments: CommentTable = {}, frames: FrameTable = {},
    schemaInput: Schema = coreSchema as Schema, context: PrintContext = {}, options: PrintOptions = {}): PrintResult =>
    printCore(blocks, comments, frames, schemaInput, context, options, true);

export interface PrintSegmentRequest {topId: string; options?: PrintOptions}

/**
 * Synchronously reprint independent selected roots using full-page tables and one
 * schema/context. Derived setup lives only for this call; identifiers, aliases,
 * visited blocks, diagnostics and ranges remain fresh for every request.
 * Like options.only, roots have absolute positions, no frame wrapper or loose notes.
 * Inputs must be stable plain VM data for the duration of the call (not getters
 * whose values depend on read order). Ordinary printDslWithRanges is unchanged.
 */
export const printDslSegmentsWithRanges = (blocks: BlockTable, comments: CommentTable,
    schemaInput: Schema, context: PrintContext, requests: PrintSegmentRequest[]): PrintResult[] => {
    if (requests.length <= 1) return requests.map(({topId, options}) =>
        printDslWithRanges(blocks, comments, {}, schemaInput, context, {...options, only: [topId]}));
    const prepared = prepareSegments(blocks, comments, schemaInput, context);
    return requests.map(({topId, options}) =>
        printCore(blocks, comments, {}, schemaInput, context, {...options, only: [topId]}, true, undefined, prepared));
};
