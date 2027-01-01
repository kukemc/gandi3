/**
 * 动态扩展积木（GandiPython 的 Python 积木）的变体。
 *
 * Python 扩展给每个 .py 里的函数生成一块积木，但操作码只有两个：返回值 / 布尔积木是
 * `GandiPython_runPythonAndReturn`，命令积木（没有返回注解或返回列表）是 `GandiPython_runPython`。
 * 每块实例的函数名、文件名和参数名存在 `mutation.blockInfo` 里（`extra.FILE`、`extra.METHOD`、`arguments`）。
 * schema 按操作码存，后注册的变体会盖掉前面的，命令行按参数名新建前面的变体就报 E_UNKNOWN_ARG。
 *
 * 这里把同一操作码的所有变体都记在 schema 上（`dynamicVariants`），编译时按实例的 blockInfo、
 * 调用里写的 METHOD / FILE、或参数名挑出对应的变体，打印时按实例自己的 blockInfo 写回 METHOD / FILE，
 * 这样每个变体都能新建、读回和往返。
 */
import type {BlockSpec} from './compiler';
import type {VmBlock} from './blocks';

export interface DynamicVariant {
    shape: BlockSpec['shape'];
    inputs: BlockSpec['inputs'];
    fields: BlockSpec['fields'];
    parameters: string[];
    text?: BlockSpec['text'];
    /** 这一块在积木栏里的 blockInfo（实例 mutation.blockInfo 就是它） */
    blockInfo: Record<string, unknown>;
    /** 生成的 Python 积木：文件名和函数名；通用的「调用文件 … 中的方法 …」积木没有 */
    file?: string;
    method?: string;
}

type Any = any;

export const methodNameOf = (info: Any): string | undefined => {
    const method = info?.extra?.METHOD;
    if (typeof method === 'string') return method;
    if (method && typeof method === 'object' && typeof method.name === 'string') return method.name;
    return undefined;
};

export const fileNameOf = (info: Any): string | undefined =>
    typeof info?.extra?.FILE === 'string' ? info.extra.FILE : undefined;

/** 实例上存的 blockInfo（VM 读进来是对象；别处可能还是 JSON 字符串） */
export const blockInfoOf = (block: VmBlock | undefined): Any => {
    const raw = block?.mutation?.blockInfo;
    if (!raw) return null;
    if (typeof raw === 'string') {
        try { return JSON.parse(raw); } catch { return null; }
    }
    return typeof raw === 'object' ? raw : null;
};

export const sameVariant = (a: Any, b: Any): boolean => {
    if (!a || !b) return false;
    const am = methodNameOf(a), bm = methodNameOf(b);
    if (am === undefined || bm === undefined) return am === bm && !a.extra?.METHOD === !b.extra?.METHOD &&
        String(a.blockType ?? '') === String(b.blockType ?? '');
    return am === bm && fileNameOf(a) === fileNameOf(b) && String(a.blockType ?? '') === String(b.blockType ?? '');
};

/** 函数名和文件没变时，参数名、参数类型或运行时用到的函数参数仍可能改过 */
export const sameVariantSignature = (a: Any, b: Any): boolean => {
    const signature = (info: Any): string => {
        const args = Object.entries<Any>(info?.arguments ?? {})
            .filter(([, argument]) => String(argument?.type ?? '').toLowerCase() !== 'image')
            .map(([name, argument]) => [name, String(argument?.type ?? '').toLowerCase(),
                argument?.menu ?? null, argument?.shadowType ?? null]);
        const method = info?.extra?.METHOD;
        const methodArgs = method && typeof method === 'object' && Array.isArray(method.args) ?
            method.args.map((item: Any) => [item?.name ?? null, item?.type ?? null]) : null;
        return JSON.stringify([String(info?.blockType ?? '').toLowerCase(), args, methodArgs, Number(info?.branchCount ?? 0)]);
    };
    return signature(a) === signature(b);
};

export const variantSpec = (base: BlockSpec, variant: DynamicVariant): BlockSpec => ({
    ...base,
    shape: variant.shape,
    inputs: variant.inputs,
    fields: variant.fields,
    parameters: variant.parameters,
    ...(variant.text ? {text: variant.text} : {})
});

/** 没登记的 blockInfo（文件改过、扩展没重新生成）：按它自己的 arguments 拼一份签名，读回时不丢参数 */
export const specFromBlockInfo = (base: BlockSpec, info: Any): BlockSpec => {
    const inputs: BlockSpec['inputs'] = {};
    const fields: BlockSpec['fields'] = {};
    const parameters: string[] = [];
    for (const [name, argument] of Object.entries<Any>(info?.arguments ?? {})) {
        parameters.push(name);
        const type = String(argument?.type ?? '').toLowerCase();
        if (argument?.menu === 'LIST_MENU') fields[name] = {dynamicOptions: true};
        else inputs[name] = {type: type.includes('boolean') ? 'boolean' : type === 'number' ? 'number' : 'string'};
    }
    const blockType = String(info?.blockType ?? '').toLowerCase();
    const shape: BlockSpec['shape'] = blockType.includes('boolean') ? 'boolean' :
        blockType.includes('reporter') ? 'reporter' : blockType.includes('hat') ? 'hat' : 'command';
    return {...base, shape, inputs, fields, parameters};
};

/** 旧积木的原签名里没有、当前变体新增的参数（含输入和下拉字段互换了形式的参数） */
export const addedVariantParameters = (old: VmBlock, spec: BlockSpec): string[] => {
    const info = blockInfoOf(old);
    const previous: Record<string, unknown> = info?.arguments ?? {};
    const has = (object: object | undefined, name: string): boolean =>
        !!object && Object.prototype.hasOwnProperty.call(object, name);
    const parameters = spec.parameters ?? [...Object.keys(spec.fields), ...Object.keys(spec.inputs)];
    return parameters.filter(name => {
        const input = has(spec.inputs, name), field = has(spec.fields, name);
        if ((input && has(old.inputs, name)) || (!input && field && has(old.fields, name))) return false;
        if (!has(previous, name)) {
            // 原签名里就有的子积木堆不重复补
            if (spec.inputs[name]?.type === 'stack') {
                const index = name === 'SUBSTACK' ? 1 : Number(name.slice('SUBSTACK'.length));
                return !(index <= Number(info?.branchCount ?? 0));
            }
            return true;
        }
        return (input && has(old.fields, name)) || (!input && field && has(old.inputs, name));
    });
};

/** 新增参数的默认值，和积木栏里新建这块积木时一样 */
export const variantDefault = (spec: BlockSpec, name: string, schema: Record<string, BlockSpec>,
    dynamicOptions?: Record<string, Record<string, string[]>>): string | number | boolean | null => {
    const input = spec.inputs[name];
    if (!input) {
        const field = spec.fields[name];
        return field?.defaultValue ?? field?.options?.[0] ?? '';
    }
    if (input.type === 'boolean' || input.type === 'stack') return null;
    const opcode = input.shadowOpcode ?? (input.type === 'number' ? 'math_number' : 'text');
    const fieldName = Object.keys(schema[opcode]?.fields ?? {})[0] ?? (opcode.startsWith('math_') ? 'NUM' : 'TEXT');
    const options = dynamicOptions?.[opcode]?.[fieldName] ?? schema[opcode]?.fields?.[fieldName]?.options;
    if (input.defaultValue !== undefined) return input.defaultValue;
    return options?.[0] ?? (opcode.startsWith('math_') ? 0 : opcode === 'colour_picker' ? '#000000' : '');
};

export const cloneInfo = (info: Any): Any => JSON.parse(JSON.stringify(info ?? {}));
