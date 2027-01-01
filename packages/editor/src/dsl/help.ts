import coreSchema from './core-schema.json';
import type {BlockSpec, Schema} from './compiler';
import {displayOpcode} from './blocks';
import {visibleWords} from '../blocks/variantSearch';
import {callbackLayout, callbackParamName, hatLayout, hatParamDefault, isActorGroup, isShaderVector} from './dynamic';
import {moreDataTypesIds} from './sugar/moreDataTypes';
import {MARKET_SUGAR_EXAMPLES, SUGAR_EXAMPLES} from './sugar/moreDataTypesSyntax';
import {projectGuides} from '../../../cli/lib/project-guides.mjs';
import {getDslGuide as getStaticDslGuide, hasDslGuide} from '../../../cli/lib/dsl-guides.mjs';
import {nativeGuides} from '../../../cli/lib/native-guides.mjs';
import {developmentGuides, type DevelopmentGuideTopic} from '../../../cli/lib/development-guides.mjs';

export interface BlockHelp {
    opcode: string;
    shape: BlockSpec['shape'];
    category?: string;
    text?: BlockSpec['text'];
    variant?: BlockSpec['variant'];
    fields: BlockSpec['fields'];
    inputs: BlockSpec['inputs'];
    example: string;
    /** 有 JavaScript 写法的积木：example 是 JavaScript 写法，这里是等价的 category.block(...) 调用 */
    blockCall?: string;
}

/**
 * 有 JavaScript 写法的积木（控制、运算、变量、列表）的示例。名字沿用示例里的 myVariable / myList；
 * 积木式的 `category.block(...)` 调用一直可用，见 blockCall。每一条都由测试编译、往返过。
 */
const JS_EXAMPLES: Record<string, string> = {
    control_if: 'if (sensing.mousedown()) {}',
    control_if_else: 'if (sensing.mousedown()) {} else {}',
    control_forever: 'while (true) {}',
    control_while: 'while (sensing.mousedown()) {}',
    control_repeat: 'repeat(10, () => {});',
    control_repeat_until: 'repeatUntil(sensing.mousedown(), () => {});',
    control_for_each: 'for (let myVariable = 1; myVariable <= 10; myVariable++) {}',
    control_switch: 'switch ("a") { case 1: looks.say("one"); break; case "A": break; default: looks.say("other"); }' +
        '  // the value can be any reporter; compares like = (ignores case); every case ends with break, no fall-through',
    control_wait: 'wait(1);',
    control_wait_until: 'waitUntil(sensing.mousedown());',
    control_stop: 'stop("all");',
    control_break: 'while (true) { break; }  // inside repeat / repeatUntil callbacks write control.break()',
    control_continue: 'while (true) { continue; }  // inside repeat / repeatUntil callbacks write control.continue()',
    procedures_return: 'define("name", () => { return 1; });',
    data_setvariableto: 'myVariable = 0;  // myVariable += 1 changes by; myVariable++ also works',
    data_changevariableby: 'myVariable += 1;  // myVariable -= 1, myVariable++, myVariable--',
    data_addtolist: 'myList.push("item");',
    data_insertatlist: 'myList.insert(1, "item");  // positions start at 1',
    data_deleteoflist: 'myList.remove(1);',
    data_deletealloflist: 'myList.clear();',
    data_replaceitemoflist: 'myList[1] = "item";',
    data_itemoflist: 'looks.say(myList[1]);  // positions start at 1',
    data_lengthoflist: 'looks.say(myList.length);',
    data_listcontainsitem: 'if (myList.includes("item")) {}',
    data_itemnumoflist: 'looks.say(myList.indexOf("item"));  // 0 when missing',
    operator_add: 'looks.say(1 + 2);  // "a" + 1 with a string literal joins text',
    operator_subtract: 'looks.say(5 - 2);  // -x is 0 - x',
    operator_multiply: 'looks.say(3 * 4);',
    operator_divide: 'looks.say(7 / 2);',
    operator_mod: 'looks.say(7 % 3);  // takes the sign of the divisor: -7 % 3 is 2',
    operator_power: 'looks.say(2 ** 3);',
    operator_gt: 'if (1 > 2) {}',
    operator_lt: 'if (1 < 2) {}',
    operator_equals: 'if (1 == 2) {}  // case-insensitive; != is not equals; <= and >= are not > and not <',
    operator_strictequals: 'if ("a" === "A") {}  // case-sensitive',
    operator_and: 'if (sensing.mousedown() && sensing.mousedown()) {}',
    operator_or: 'if (sensing.mousedown() || sensing.mousedown()) {}',
    operator_not: 'if (!sensing.mousedown()) {}',
    operator_ternary: 'looks.say(sensing.mousedown() ? "a" : "b");',
    operator_join: 'looks.say(`hello ${"world"}`);',
    operator_length: 'looks.say("abc".length);',
    operator_letter_of: 'looks.say("abc"[1]);  // positions start at 1',
    operator_contains: 'if ("abc".includes("a")) {}',
    operator_round: 'looks.say(Math.round(1.5));',
    operator_random: 'looks.say(random(1, 10));',
    operator_mathop: 'looks.say(Math.abs(-1));  // Math.floor/ceil/sqrt/log/log10/exp; sin(x) cos(x) tan(x) asin(x) acos(x) atan(x) use degrees'
};

// 扩展的 text / category 不一定是字符串，非字符串当作没有
const lower = (value: unknown): string => typeof value === 'string' ? value.toLocaleLowerCase() : '';

export const getBlocksHelp = (query: string, extensions: Schema = {}, limit = 20): BlockHelp[] => {
    const schema: Schema = {...coreSchema as Schema, ...extensions};
    const needle = query.trim().toLocaleLowerCase();
    const tokens = needle.split(/[\s_.-]+/).filter(Boolean);
    const entries = Object.entries(schema).filter(([opcode, spec]) =>
        !needle || opcode.toLocaleLowerCase().includes(needle) ||
        lower(spec.text?.zh).includes(needle) || lower(spec.text?.en).includes(needle) ||
        tokens.every(token => [opcode, spec.category, displayOpcode(opcode, spec.category), spec.text?.zh, spec.text?.en,
            spec.variant?.label, spec.variant?.text, ...(spec.variant ? [visibleWords(spec.variant.text).replace(/\s+/g, ''),
                visibleWords(spec.text?.en).replace(/\s+/g, '')] : [])]
            .some(value => lower(value).includes(token)) ||
            (spec.dynamicVariants ?? []).some(variant => [variant.text?.en, variant.method, variant.file]
                .some(value => lower(value).includes(token)))));
    entries.sort(([left], [right]) => Number(right.toLocaleLowerCase() === needle) -
        Number(left.toLocaleLowerCase() === needle) || left.localeCompare(right));
    // 动态扩展积木（GandiPython）同一操作码有多个变体：每个变体各列一条，示例带上 METHOD / FILE
    const expanded: Array<[string, BlockSpec, string[]?]> = [];
    for (const [opcode, spec] of entries) {
        const variants = spec.dynamicVariants;
        if (!variants?.length) { expanded.push([opcode, spec]); continue; }
        for (const variant of variants) {
            const selectors = variant.method !== undefined ? [`METHOD: ${JSON.stringify(variant.method)}`,
                ...(variant.file !== undefined ? [`FILE: ${JSON.stringify(variant.file)}`] : [])] : undefined;
            expanded.push([opcode, {...spec, shape: variant.shape, inputs: variant.inputs, fields: variant.fields,
                parameters: variant.parameters, ...(variant.text ? {text: variant.text} : {})}, selectors]);
        }
    }
    return expanded.slice(0, limit).map(([opcode, spec, variantSelectors]) => {
        // 示例要能照抄：数字框给数字、菜单给第一个选项、变量 / 列表 / 广播给声明过的名字（写法见 get_guide variables）
        // hat 的参数椭圆不是位置参数：写成回调的形参 (a, b) => {...}（形参个数决定可增减的槽数）
        const layout = hatLayout(spec);
        const hatNames = layout ? [...layout.statics.map(name => hatParamDefault(opcode, name, spec)),
            ...layout.groups.flatMap(index => {
                const group = spec.variadic![index];
                return Array.from({length: Math.max(group.min, group.start, 1)}, (_, unit) =>
                    String(group.slots[0].defaults?.[unit] ?? `${group.slots[0].name}${unit + 1}`));
            })] : [];
        // 带参数槽的回调积木（遍历、map、reduce……）：参数槽写成回调形参，回调体是最后一个参数
        const callback = callbackLayout(spec);
        const fixed = (spec.parameters ?? [...Object.keys(spec.fields), ...Object.keys(spec.inputs)])
            .filter(name => !layout?.statics.includes(name) && !callback?.slots.includes(name) && name !== callback?.body);
        const example1 = (input: BlockSpec['inputs'][string] | undefined): string => {
            if (input?.type === 'boolean') return 'sensing.mousedown()';
            if (input?.defaultValue !== undefined) return JSON.stringify(input.defaultValue);
            const shadow = input?.shadowOpcode;
            if (shadow === 'math_number' || shadow === 'math_angle') return '0';
            if (shadow && schema[shadow]) {
                const menu = Object.values(schema[shadow].fields)[0];
                if (menu?.options?.length) return JSON.stringify(menu.options[0]);
            }
            return input?.type === 'number' ? '0' : '""';
        };
        // 可变输入组：一个槽写数组，键值两个槽写对象 / 元组数组；没有固定参数时对象会被当成具名写法，用元组数组
        const groups = (spec.variadic ?? []).filter(group => group.compact && !group.slots[0].hatParam).map(group => {
            if (isActorGroup(group)) return '"tag:enemy"';
            if (isShaderVector(opcode, group)) return '0, 1';
            const count = Math.max(group.min, group.start, 1);
            const cell = (slot: (typeof group.slots)[number], unit: number): string => {
                const fallback = slot.defaults?.[unit - 1];
                return example1({type: slot.type === 'stack' ? 'string' : slot.type,
                    ...(slot.shadowOpcode ? {shadowOpcode: slot.shadowOpcode} : {}),
                    ...(typeof fallback === 'string' || typeof fallback === 'number' ? {defaultValue: fallback} : {})});
            };
            const units = Array.from({length: count}, (_, index) => index + 1);
            if (group.slots.length === 1) return `[${units.map(unit => cell(group.slots[0], unit)).join(', ')}]`;
            if (group.slots.length === 2 && fixed.length) {
                return `{${units.map(unit => {
                    const key = String(group.slots[0].defaults?.[unit - 1] ?? `k${unit}`);
                    return `${/^[A-Za-z_$][\w$]*$/.test(key) ? key : JSON.stringify(key)}: ${cell(group.slots[1], unit)}`;
                }).join(', ')}}`;
            }
            return `[${units.map(unit => `[${group.slots.map(slot => slot.kind === 'branch' ? '() => {}' : cell(slot, unit)).join(', ')}]`).join(', ')}]`;
        });
        const slots = fixed.map(name => {
            const field = spec.fields[name];
            if (field) {
                // data_listcontents 的字段名是 LIST，schema 里记的类型却是 variable（积木库的历史写法）
                if (field.variableType === 'list' || name === 'LIST') return 'myList';
                if (field.variableType === 'broadcast_msg' || field.variableType === 'broadcast') return 'myMessage';
                if (field.variableType !== undefined) return 'myVariable';
                return JSON.stringify(field.options?.[0] ?? '');
            }
            const input = spec.inputs[name];
            if (input?.type === 'stack') return '() => {}';
            if (input?.type === 'boolean') return 'sensing.mousedown()';
            if (input?.defaultValue !== undefined) return JSON.stringify(input.defaultValue);
            const shadow = input?.shadowOpcode;
            if (shadow === 'math_number' || shadow === 'math_angle') return '0';
            if (shadow === 'math_positive_number' || shadow === 'math_whole_number' || shadow === 'math_integer') return '1';
            if (shadow === 'colour_picker') return '"#ff0000"';
            if (shadow === 'event_broadcast_menu') return 'myMessage';
            if (shadow && schema[shadow]) {
                const menu = Object.values(schema[shadow].fields)[0];
                if (menu?.options?.length) return JSON.stringify(menu.options[0]);
            }
            return input?.type === 'number' ? '0' : '""';
        });
        const call = displayOpcode(opcode, spec.category);
        const args = variantSelectors ?
            `{ ${[...variantSelectors, ...[...slots, ...groups].map((text, index) => {
                const name = [...fixed, ...groups][index];
                return name && /^[A-Za-z_$][\w$]*$/.test(name) ? `${name}: ${text}` : text;
            })].join(', ')} }` :
            [...slots, ...groups].join(', ');
        const opcodeText = opcode.startsWith('event_when') ? `when.${opcode.slice(10)}` : call;
        const callbackArgument = callback ? `(${callback.slots.map(name => callbackParamName(opcode, name, spec)).join(', ')}) => ${
            callback.kind === 'branch' ? '{}' : example1(spec.inputs[callback.body])}` : '';
        const example = opcode === 'procedures_run_branch' ? 'body();' :
            opcode === 'procedures_call' ? 'call["name %n"](10);' :
                opcode === 'procedures_call_with_return' ? 'looks.say(call["name"]());' :
                    opcode === 'procedures_definition' ? 'define("name", () => {});' :
                        `${opcodeText}(${args}${spec.shape === 'hat' ? `${args ? ', ' : ''}(${hatNames.join(', ')}) => {}` : ''}${
                            callbackArgument ? `${args ? ', ' : ''}${callbackArgument}` : ''});`;
        const mdtId = moreDataTypesIds(schema).find(id => opcode.startsWith(`${id}_`));
        const sugar = mdtId ? SUGAR_EXAMPLES[opcode.slice(mdtId.length + 1)] ?? MARKET_SUGAR_EXAMPLES[opcode.slice(mdtId.length + 1)] : undefined;
        const javascript = sugar ?? (schema[opcode] === coreSchema[opcode as keyof typeof coreSchema] ? JS_EXAMPLES[opcode] : undefined);
        const actor = spec.variadic?.find(isActorGroup);
        const inputs: BlockSpec['inputs'] = actor ? {...spec.inputs, AS1: {type: 'string', required: false,
            defaultValue: '_myself_', shadowOpcode: actor.slots[0].shadowOpcode}} : spec.inputs;
        return {opcode, shape: spec.shape, category: spec.category, text: spec.text,
            ...(spec.variant ? {variant: spec.variant} : {}),
            fields: spec.fields, inputs, example: javascript ?? example, ...(javascript ? {blockCall: example} : {})};
    });
};

export const getBlocksHelpPage = (query: string, extensions: Schema = {}, limit = 20, offset = 0) => {
    const all = getBlocksHelp(query, extensions, Number.MAX_SAFE_INTEGER);
    const items = all.slice(offset, offset + limit);
    return {items, total: all.length, offset, limit, hasMore: offset + items.length < all.length,
        nextOffset: offset + items.length < all.length ? offset + items.length : null,
        ...(all.length ? {} : {suggestions: ['Try an exact opcode, e.g. control_wait',
            'Use category and words, e.g. control wait', 'Query extensions before guessing uninstalled opcodes']})};
};

// 给 AI 看的英文说明；里面的虚拟路径是固定目录名，不是界面文案
const SCRIPTS_GUIDE = [ // @i18n-ignore
    'Automation scripts are project files at /自动化/scripts/<name>.js. Write one with write_file (baseRev null)', // @i18n-ignore
    'or apply_patch, read_file it to get rev, then run_sandbox_js({path, expectedRev: rev, input}).',
    'The file defines async function main({vfs, tools, net, input, log}) and returns JSON.',
    'vfs.list(prefix); vfs.read(ref) -> {id, path, rev, content}; vfs.search(query, {prefix, mode});',
    'vfs.write(ref, content, {baseRev}) (omit baseRev to use the current one, null to create); vfs.remove(ref).',
    'tools.call(name, args) reaches get_overview, list_files, read_file, search, check, get_blocks_help, get_guide,',
    'list_extensions, write_file and apply_patch. tools.call("list_files") returns an array, or {files, hidden, hint} when rig files',
    'were left out (pass includeRig: true); vfs.list always returns the plain array.',
    'net.request({url, method, headers, body, as: "text" | "json" | "base64", purpose}) reaches public https sites',
    'after the user allows it and returns {status, ok, headers, body}.',
    'Writes are staged (reads see them) and validated before sequential commit when main() finishes.',
    'Calling run/read_state/assert/view/read_logs first commits staged writes; these early batches remain',
    'if the script later throws and are reported in committedBeforeRun. Failed commits attempt per-file CAS rollback;',
    'intervening edits or revoked permissions are skipped and reported, never overwritten. There is no DOM, fetch, import or timers.',
    'Limits: 20 s, 64 MB, about 1000 recursion levels, 500 host calls, 20 requests. dryRun: true previews changes.'
].join(' ');

export const getDslGuide = (topic: 'syntax' | 'variables' | 'procedures' | 'frames' | 'diagnostics' | 'scripts' |
    'project' | 'organize' | 'scenes' | 'data-structures' | 'examples' | 'timing' | 'performance' | 'score' | 'comments' | 'extensions' | 'physics' | 'particles' | 'lighting' | 'camera-hud' | 'solid' | 'ui-motion' | 'shaders' | 'testing' | 'assertions' | DevelopmentGuideTopic): string => {
    if (Object.prototype.hasOwnProperty.call(developmentGuides, topic)) return developmentGuides[topic as DevelopmentGuideTopic];
    if (Object.prototype.hasOwnProperty.call(nativeGuides, topic)) return nativeGuides[topic as keyof typeof nativeGuides];
    if (hasDslGuide(topic)) return getStaticDslGuide(topic);
    if (Object.prototype.hasOwnProperty.call(projectGuides, topic)) return projectGuides[topic as keyof typeof projectGuides];
    switch (topic) {
    case 'variables': return 'Declare with const score = stage.variable("score", 0), const items = sprite.list("items", []), or const message = broadcast("message"). Select a broadcast menu with event.broadcast(message), not event.broadcast("message"); a computed broadcast uses a reporter expression. Variables and lists that already exist in the project (this sprite or the stage) can be used by name without declaring them; declare only to create one, or to pick between a sprite and a stage variable of the same name. References alone never create variables.';
    case 'diagnostics': return 'Compiler diagnostics include code, path, line, column, severity, message, and an optional fix. Check with compileDsl without applying the result before writing to a project.';
    case 'project': return 'The project is a real virtual source tree, NOT the host filesystem: list_files({kind:"blocks"}) for each sprite and its existing pages. A sprite/stage/module has a directory with a main .js block page; write_file({ref:"<sprite folder>/battle/logic.js",content:"...",baseRev:null}) creates a separate page and intermediate folders. write_file with a path ending / and baseRev:null creates an empty page folder. Every page executes in the same target; split by feature and read each page rev before edits. get_overview, project_outline and search reveal the rest of the project; variables.json and assets are also files. check is read-only: pass content and a safe new .js page path under an existing canonical target directory to validate a prospective page without creating pages, declarations or extensions. The result identifies target/stage/schema context. Creating a new page still validates during write; check never supplies a revision or bypasses CAS.';
    case 'extensions': return 'Query first: list_extension_sources({}) reports all configured library statuses; list_extensions({query,limit:50,offset:0,searchIn:"all"}) searches multilingual introductions, exact IDs/aliases and registered block metadata/localization vocabulary. Page until hasMore=false, but incomplete sources mean a missing match is unknown. Vocabulary is candidate evidence, not block proof. lookup_extension({extensionId}) returns introductions/authors/docs or exact marketplace-ID JSON lookup. get_extension_blocks({extensionId,query:"",limit:50,source:"auto"}) directly lists exact runtime block metadata when registered, otherwise safely parsed inert source previews. It never installs or calls extension constructors/getInfo/dynamic menus. schemaSource:"source", complete:false, runnable:false means partial preview, not usable DSL; source:"runtime" requires registered metadata. The separate CCW community marketplace has no verified exhaustive enumeration. add_extension executes third-party code and needs human confirmation; after installation use get_blocks_help for current DSL examples and check before write. Never invent opcodes or treat unknown as unsupported.';
    case 'scripts': return SCRIPTS_GUIDE;
    default: return 'Unknown guide topic; query project, variables, testing or assertions.';
    }
};
