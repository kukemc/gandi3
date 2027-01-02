/**
 * Teach Blockly about extension blocks.
 *
 * Core blocks are compiled into blocks_compressed_vertical.js, but extension
 * blocks -- pen, music, text-to-speech, and anything a project pulls in -- are
 * described by the VM at run time and have no definition on the Blockly side
 * until someone makes one.  Without that, loading a project that uses them
 * fails outright: Blockly walks the XML, finds no constructor for
 * `pen_setPenSizeTo`, and throws part way through, leaving an empty workspace.
 *
 * The VM announces each extension with EXTENSION_ADDED as it loads.  A
 * workspace panel, though, only loads Blockly when it is first opened, which is
 * usually *after* the project -- so subscribing is not enough on its own, and
 * the extensions already registered are replayed at install time.
 */

import {makeExpandableExtensionBlock, readExpandableSpecs, type ExpandableSpec} from './expandableBlocks';
import {makeDynamicExtensionBlock, type DynamicBlockEntry} from './dynamicExtensionBlocks';
import {BLOCKS_MEDIA} from './loadBlockly';
import {installVariants} from './blockVariants';
import {installPlaceholderBlocks, noticeRealDefinitions} from './placeholders';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

/**
 * `media://xxx.svg` → 积木库自带素材的真地址。
 *
 * VM 给 LOOP 型积木的底部加一个循环箭头时，写的 src 是 `media://repeat.svg`
 * （`runtime._convertBlockForScratchBlocks`，扩展也可以用 `branchIconURI` 自己
 * 指定）。那是个**伪协议**，得由宿主解析成自己的素材路径 —— 而在此之前这里没人
 * 解析，浏览器当它是个取不到的 URL，于是每块扩展 LOOP 积木底下都挂着一个破图标。
 *
 * 素材就在积木库自己的 media 目录里（`repeat.svg` 一直都在），也正是注入 Blockly
 * 时给的那个 `media` 路径。
 * @param json 一块积木的 JSON，会就地改。
 * @returns 同一份 JSON。
 */
const resolveMedia = (json: Any): Any => {
    for (let i = 0; json[`args${i}`] !== undefined; i++) {
        const args = json[`args${i}`];
        if (!Array.isArray(args)) {
            continue;
        }
        for (const arg of args) {
            if (arg && typeof arg.src === 'string' && arg.src.startsWith('media://')) {
                arg.src = BLOCKS_MEDIA + arg.src.slice('media://'.length);
            }
        }
    }
    return json;
};

/** Extension ids whose blocks could not be defined, for the panels to report. */
export const unsupported = new Set<string>();

const defineCategory = (blockly: Any, categoryInfo: Any, runtime?: Any, notify = true): void => {
    /*
     * There may be no category.
     *
     * EXTENSION_ADDED is a public event, and extensions emit it themselves --
     * with nothing at all -- to get hold of the editor's Blockly: they fire
     * it and watch what the listener reaches for.  Throwing on that took the
     * extension down with us, and because a failed extension used to abort the
     * whole load, three of them doing it meant the project would not open.
     */
    if (!categoryInfo) {
        return;
    }
    const define = (blockInfoArray: Any[]): void => {
        if (!blockInfoArray || blockInfoArray.length === 0) {
            return;
        }
        const staticJson: Any[] = [];
        // 声明了可扩展参数段（➕➖）的那几块，等 JSON 注册完再覆盖，见下面。
        const expandable: {json: Any; specs: ExpandableSpec[]}[] = [];
        // 动态积木（GandiPython 这类）：每块实例的形状随 <mutation> 里的 blockInfo
        // 变，要用工厂（init + mutationToDom + domToMutation）逐块造 —— 旧版编辑器
        // 就是这么做的，这里以前直接跳过，于是扩展明明加载了，积木还是占位块。
        const dynamic: DynamicBlockEntry[] = [];
        for (const blockInfo of blockInfoArray) {
            if (blockInfo.info && blockInfo.info.isDynamic) {
                dynamic.push(blockInfo);
            } else if (blockInfo.json) {
                staticJson.push(resolveMedia(blockInfo.json));
                const specs = readExpandableSpecs(blockInfo.info);
                if (specs) {
                    expandable.push({json: blockInfo.json, specs});
                }
            }
            // Anything else is a separator or similar, and defines no block.
        }
        if (staticJson.length > 0) {
            blockly.defineBlocksWithJsonArray(staticJson);
        }
        /*
         * 动态积木的工厂装在静态 JSON 之后（互不冲突：类型不同），并同样在
         * noticeRealDefinitions 之前 —— 若作品先用占位块顶上了，真定义盖上去时
         * 面板会按 mutation 重填，见 placeholders.ts。
         */
        for (const entry of dynamic) {
            blockly.Blocks[`${categoryInfo.id}_${entry.info.opcode}`] =
                makeDynamicExtensionBlock(blockly, categoryInfo, entry, runtime);
        }
        /*
         * 可扩展参数段：VM 那份 JSON 照常用（颜色、扩展图标、tooltip 都从它
         * 来），但形状换成自己长的 —— 槽数是变的，写死在 message0 里就加不了。
         *
         * 必须排在 defineBlocksWithJsonArray **之后**：那一句会把
         * `Blockly.Blocks[type]` 整个换成一份只会 jsonInit 的定义，先覆盖就白
         * 覆盖了。
         */
        for (const {json, specs} of expandable) {
            const mixin = makeExpandableExtensionBlock(blockly, json, specs);
            // 撑不起可扩展段的形状返回 null，这时保留 VM 那份定死形状的定义 ——
            // 积木还是好的，只是没有 ➕➖，比整块积木不存在强得多。
            if (mixin) {
                blockly.Blocks[json.type] = mixin;
            }
        }
    };

    // Menus and custom fields are blocks too -- shadow blocks -- and the blocks
    // that use them will not load unless these exist first.
    const fieldTypes = categoryInfo.customFieldTypes ?? {};
    define(Object.keys(fieldTypes).map(name => fieldTypes[name].scratchBlocksDefinition));
    define(categoryInfo.menus);
    define(categoryInfo.blocks);
    installVariants(blockly, categoryInfo.blocks ?? []);
    for (const entry of categoryInfo.blocks ?? []) {
        const layout = entry.info?.layout;
        const type = entry.json?.type;
        const def = blockly.Blocks[type];
        if (!def || !layout) continue;
        if (!Array.isArray(layout.rows) || !layout.rows.length) {
            // 只提供短名称的长积木不改变工作区形状和序列化。
            if (typeof layout.summary === 'string' && layout.summary.trim()) {
                blockly.Blocks[type] = {...def, gandiLayout_: {summary: layout.summary, ...(typeof layout.summaryInput === 'string' ? {summaryInput: layout.summaryInput} : {})}};
            }
            continue;
        }
        const {domToMutation, mutationToDom} = def;
        blockly.Blocks[type] = {
            ...def,
            gandiLayout_: layout,
            mutationToDom(this: Any) {
                const xml = mutationToDom?.call(this);
                if (!this.gandiView_) return xml || null;
                const result = xml || document.createElement('mutation');
                result.setAttribute('gandiview', this.gandiView_);
                return result;
            },
            domToMutation(this: Any, xml: Element) {
                const view = xml.getAttribute('gandiview') || '';
                this.gandiView_ = ['rows', 'folded', 'compact'].includes(view) ? view : '';
                domToMutation?.call(this, xml);
                // 撤销只回放 mutation，固定槽的积木没有会触发重画的增删操作。
                if (this.rendered) this.render();
            }
        };
    }
    // 注释的内容就是积木要展示的正文；其它字符串输入（包括同块的 INPUT）仍可截断。
    if (categoryInfo.id === 'lmscomments') {
        for (const blockInfo of categoryInfo.blocks ?? []) {
            const definition = blockly.Blocks[blockInfo.json?.type];
            if (definition) {
                definition.fullWidthTextInputs_ = ['COMMENT'];
            }
        }
    }
    // 这个扩展的积木之前可能是占位块顶着的（装作品时它还没到）；现在真定义
    // 盖上去了，通知面板重填。见 placeholders.ts。
    if (notify) {
        noticeRealDefinitions(blockly);
    }
};

/**
 * 一个类别用到的全部积木类型：积木、菜单（影子积木）、自定义字段。
 * 动态积木的类型是 `<类别>_<opcode>`，不在它的 json 里。
 */
const typesOf = (categoryInfo: Any): string[] => {
    const types: string[] = [];
    for (const field of Object.values(categoryInfo.customFieldTypes ?? {}) as Any[]) {
        types.push(field?.scratchBlocksDefinition?.json?.type);
    }
    for (const menu of categoryInfo.menus ?? []) {
        types.push(menu?.json?.type);
    }
    for (const block of categoryInfo.blocks ?? []) {
        types.push(block?.info?.isDynamic ? `${categoryInfo.id}_${block.info.opcode}` : block?.json?.type);
    }
    return types.filter(Boolean);
};

/**
 * 只在 `fn` 执行期间让一个**没装进作品**的扩展的积木有定义，出来时原样还回去。
 *
 * 扩展库详情要把没装的扩展的积木画出来，画积木要有 `Blockly.Blocks[类型]`；可定义留下来
 * 就有副作用：作品里缺这个扩展时本该是灰色占位块的积木，会被换成真积木（却没有扩展去
 * 跑它），`noticeRealDefinitions` 还会让所有面板重填一遍。所以这里不通知、不留痕：
 * 进来前什么样出去后还什么样（`fn` 必须是同步的，画完积木就还）。
 * @param blockly 积木库。
 * @param categoryInfo 预览用的 VM 里那个类别（`runtime._blockInfo` 的一项）。
 * @param runtime 那个 VM 的运行时（动态积木要用它）。
 * @param fn 画积木。
 * @returns fn 的返回值。
 */
export const withTemporaryCategory = <T>(
    blockly: Any, categoryInfo: Any, runtime: Any, fn: () => T
): T => {
    const types = typesOf(categoryInfo);
    const own = Object.prototype.hasOwnProperty;
    const before = new Map<string, {had: boolean; value: Any}>();
    for (const type of types) {
        before.set(type, {had: own.call(blockly.Blocks, type), value: blockly.Blocks[type]});
    }
    defineCategory(blockly, categoryInfo, runtime, false);
    try {
        return fn();
    } finally {
        for (const [type, old] of before) {
            if (old.had) {
                blockly.Blocks[type] = old.value;
            } else {
                delete blockly.Blocks[type];
            }
        }
    }
};

const installed = new WeakSet<object>();
const refreshListeners = new Set<(types: string[]) => void>();
const paletteListeners = new Set<() => void>();

/** 每个积木类型上一次的定义长什么样（JSON 串），BLOCKSINFO_UPDATE 拿它判断有没有真变。 */
const definitionSeen = new Map<string, string>();
/** 每个扩展分类在积木栏里的清单签名（顺序、按钮、hideFromPalette），供 ToolboxPanel 判断是否要刷新（#663）。 */
const paletteSeen = new Map<string, string>();
let unseen = 0;
const signatureOf = (block: Any): string => {
    try {
        return JSON.stringify([block?.json ?? block?.info ?? null, block?.info?.layout]) ?? '';
    } catch {
        // 序列化不了的定义（有环）当成每次都变：退回原来的行为，宁可多重建。
        unseen += 1;
        return `\u0000${unseen}`;
    }
};
const paletteSignatureOf = (categoryInfo: Any): string => {
    try {
        const blocks = (categoryInfo?.blocks ?? []) as Any[];
        return JSON.stringify(blocks.map(b => [
            b?.xml ?? '',
            Boolean(b?.info?.hideFromPalette),
            b?.info?.variantGroup?.[0]?.opcode,
            b?.info?.blockType ?? ''
        ]));
    } catch {
        unseen += 1;
        return `\u0000${unseen}`;
    }
};
/** 记下一个类别现在的定义，之后的 BLOCKSINFO_UPDATE 跟它比。 */
const rememberDefinitions = (categoryInfo: Any): void => {
    if (!categoryInfo) {
        return;
    }
    if (categoryInfo.id) {
        paletteSeen.set(categoryInfo.id, paletteSignatureOf(categoryInfo));
    }
    for (const block of [
        ...(categoryInfo.blocks ?? []), ...(categoryInfo.menus ?? []),
        ...Object.values(categoryInfo.customFieldTypes ?? {}).map(
            (field: Any) => field.scratchBlocksDefinition)
    ] as Any[]) {
        const type = block?.json?.type ?? (block?.info?.isDynamic ? `${categoryInfo.id}_${block.info.opcode}` : null);
        if (type) {
            definitionSeen.set(type, signatureOf(block));
        }
    }
};

/** Runs after refreshed extension constructors are ready, not before VM translation finishes. */
export const onExtensionBlocksRefreshed = (fn: (types: string[]) => void): (() => void) => {
    refreshListeners.add(fn);
    return () => { refreshListeners.delete(fn); };
};

/** 扩展积木栏清单变化（按钮、显隐、顺序变化）时触发，只刷新积木栏不触发工作区重建（#663）。 */
export const onExtensionPaletteRefreshed = (fn: () => void): (() => void) => {
    paletteListeners.add(fn);
    return () => { paletteListeners.delete(fn); };
};

/**
 * Register every extension the VM knows about, and keep registering as more
 * arrive.  Safe to call from each workspace panel; it only subscribes once.
 */
export const installExtensionBlocks = (blockly: Any, vm: Any): void => {
    // 先挂占位钩子：扩展没到、装作品时遇到没定义的类型，用占位块顶上，别让
    // 整个工作区报废。见 placeholders.ts。
    installPlaceholderBlocks(blockly);
    for (const categoryInfo of vm.runtime._blockInfo ?? []) {
        defineCategory(blockly, categoryInfo, vm.runtime);
        rememberDefinitions(categoryInfo);
    }
    if (installed.has(vm)) {
        return;
    }
    installed.add(vm);
    vm.on('EXTENSION_ADDED', (categoryInfo: Any) => {
        defineCategory(blockly, categoryInfo, vm.runtime);
        rememberDefinitions(categoryInfo);
    });
    vm.on('BLOCKSINFO_UPDATE', (categoryInfo: Any) => {
        defineCategory(blockly, categoryInfo, vm.runtime);
        if (!categoryInfo) {
            return;
        }
        /*
         * 只报定义真变了的类型。
         *
         * VM 每换一次编辑角色就把所有扩展的积木信息整个重发一遍（runtime.setEditingTarget →
         * requestToolboxExtensionsUpdate → refreshBlocks），内容一个字没变。以前照单全收：
         * 面板一看「这页有这个扩展的积木」就整页重建 —— 切回一个用了扩展的角色，停在池子里
         * 的工作区刚取回来就被清空重填，看上去就是「加载过了还要再加载」（PVZ_BN 的僵尸一页
         * 每次切回都重建 1 万块）。真变了的（换语言、扩展改了积木形状 / 文字 / 静态菜单）照旧报。
         */
        const types: string[] = [];
        for (const block of [
            ...(categoryInfo.blocks ?? []), ...(categoryInfo.menus ?? []),
            ...Object.values(categoryInfo.customFieldTypes ?? {}).map(
                (field: Any) => field.scratchBlocksDefinition)
        ] as Any[]) {
            const type = block?.json?.type ?? (block?.info?.isDynamic ? `${categoryInfo.id}_${block.info.opcode}` : null);
            if (!type) {
                continue;
            }
            const signature = signatureOf(block);
            if (definitionSeen.get(type) !== signature) {
                definitionSeen.set(type, signature);
                types.push(type);
            }
        }
        const palSig = paletteSignatureOf(categoryInfo);
        const palChanged = Boolean(categoryInfo.id) && paletteSeen.get(categoryInfo.id) !== palSig;
        if (palChanged) {
            paletteSeen.set(categoryInfo.id, palSig);
        }
        if (types.length > 0) {
            for (const fn of [...refreshListeners]) {
                fn(types);
            }
        }
        if (types.length > 0 || palChanged) {
            for (const fn of [...paletteListeners]) {
                fn();
            }
        }
    });
};
