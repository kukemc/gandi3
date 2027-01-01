import {Part} from './content';
import {drawBlock} from '../blockThumbs';
import {blocklyColours} from '../colours';
import {t} from '@/i18n';
import {engine, targetById} from '@/vm/engine';
import {compileDsl, type VariableBinding} from '@/dsl/compiler';
import {runtimeSchema} from '@/dsl/runtimeSchema';
import {procedureContext} from '@/dsl/procedureContext';
import {insertDsl} from '@/quickadd/dslInsert';
import {toast} from '@/ui/toast';
import {dropWorkspaceAt} from '../dragBridge';
import {parseWithSchema} from '@/dsl/extensionNeeds';

/**
 * 文字流里的一段积木。
 *
 * 用原生 DOM 造,不走 React —— 它长在一片 contentEditable 里,React 一重渲染就会把
 * 用户正在敲的东西连同光标一起冲掉。对编辑区来说它是一个不可编辑的整体
 * (contenteditable=false):光标可以从它旁边走过、退格能把它整个删掉,但打字不会跑
 * 进它里面。
 *
 * 拖它到工作区就把这段积木放进去用(跟从积木栏拖出来一个意思)。
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

const win = (): Any => window as unknown as {Blockly?: Any};

const bindings = (owner: Any): Record<string, VariableBinding> => {
    const result: Record<string, VariableBinding> = Object.create(null);
    for (const [id, raw] of Object.entries(owner?.variables ?? {})) {
        const variable = raw as Any;
        if (!['', 'list'].includes(variable?.type)) continue;
        const name = String(variable.name);
        const entry = {id, type: variable.type === 'list' ? 'list' : 'variable'} as const;
        const prior = result[name];
        result[name] = prior ? [...(Array.isArray(prior) ? prior : [prior as typeof entry]), entry] : entry;
    }
    return result;
};

/** Compile an example against the currently loaded project schema, without installing extensions. */
const snippetXml = (dsl: string, workspace: Any): string | null => {
    // Complex or long payloads show their complete source instead of an incomplete thumbnail.
    const parsed = parseWithSchema(dsl, runtimeSchema() as never);
    // 广播声明只是给出消息名称，打印广播积木时会自动生成；名称本身会显示在积木里。
    // 保留原始 DSL，拖回工作区时仍能识别这条消息。变量和列表的初始值仍显示完整代码。
    const hiddenDeclarations = parsed.declarations.some(declaration => declaration.type !== 'broadcast');
    if (parsed.diagnostics.length || parsed.scripts.length !== 1 || parsed.notes.length || hiddenDeclarations ||
        parsed.scriptFrames.some(Boolean)) return null;
    const target = targetById(workspace?.documentId);
    if (!target) return null;
    const runtime = engine.vm.runtime as Any;
    const stage = runtime.getStageForTarget?.(target) ?? runtime.getEditingStage?.() ?? runtime.getTargetForStage();
    const broadcasts: Record<string, string> = {};
    for (const owner of [stage, target]) {
        for (const [id, raw] of Object.entries(owner?.variables ?? {})) {
            if ((raw as Any).type === 'broadcast_msg') broadcasts[(raw as Any).name] = id;
        }
    }
    const result = compileDsl(dsl, {schema: runtimeSchema(),
        procedureBlocks: procedureContext(target, runtime.targets),
        variables: {stage: bindings(stage), self: target === stage ? {} : bindings(target)}, broadcasts});
    if (result.diagnostics.length || !result.blocks) return null;
    const roots = Object.values(result.blocks).filter(block => block.topLevel && !block.shadow);
    // blockToXML/textToDom nest next links. Never feed an oversized chain to the thumbnail parser.
    if (roots.length !== 1 || Object.keys(result.blocks).length > 600 ||
        Object.keys(result.frames ?? {}).length || Object.keys(result.comments ?? {}).length) return null;
    const first = roots[0];
    try {
        const schema = runtimeSchema();
        for (const item of Object.values(result.blocks)) {
            for (const [name, field] of Object.entries(item.fields)) {
                const type = schema[item.opcode]?.fields[name]?.variableType;
                if (type) field.variableType = type === 'broadcast' ? 'broadcast_msg' :
                    type === 'variable' ? '' : type;
            }
        }
        return target.blocks.blockToXML(first.id, {}, result.blocks);
    }
    catch { return null; }
};

/** 屏幕点 → 工作区坐标。 */
const toWorkspace = (ws: Any, clientX: number, clientY: number): {x: number; y: number} | null => {
    const ctm = ws?.getCanvas?.()?.getScreenCTM?.();
    if (!ctm) {
        return null;
    }
    const det = (ctm.a * ctm.d) - (ctm.b * ctm.c) || 1;
    const dx = clientX - ctm.e;
    const dy = clientY - ctm.f;
    return {
        x: ((dx * ctm.d) - (dy * ctm.c)) / det,
        y: ((dy * ctm.a) - (dx * ctm.b)) / det
    };
};

/**
 * 在落点把这段积木实例化成真积木。
 *
 * grabOffset 是按下时指针落在预览里的位置(相对预览左上角,已换成工作区单位)。
 * 减掉它,积木才会落在「拖动时看到的那个位置」—— 不减的话指针成了积木的左上角,
 * 积木会整个跑到鼠标右下方去。
 */
const dropIntoWorkspace = (
    dsl: string, clientX: number, clientY: number,
    grabOffset: {x: number; y: number}
): void => {
    const Blockly = win().Blockly;
    const ws = dropWorkspaceAt(clientX, clientY)?.workspace;
    if (!Blockly || !ws) {
        return;
    }
    const hit = toWorkspace(ws, clientX, clientY);
    if (!hit) {
        return;
    }
    const scale = ws.scale || 1;
    const at = {x: hit.x - grabOffset.x / scale, y: hit.y - grabOffset.y / scale};
    void insertDsl(ws, dsl, Math.round(at.x), Math.round(at.y)).catch(error =>
        toast.error(error instanceof Error ? error.message : t('DSL 没有可插入的积木')));
};

/**
 * 造一段积木元素。
 *
 * changed 在内容被改动(比如删掉这段)之后调,让外面把 DOM 读回去存。
 */
export type SnippetElement = HTMLElement & {disposeSnippet: () => void};

export const mountSnippet = (block: Part & {kind: 'blocks'}, changed: () => void, ownerWorkspace: Any): SnippetElement => {
    const el = document.createElement('div') as unknown as SnippetElement;
    let cancelDrag = (): void => undefined;
    el.disposeSnippet = () => cancelDrag();
    el.className = 'gc-snip';
    el.contentEditable = 'false';
    el.setAttribute('data-snippet', '1');
    el.setAttribute('data-id', block.id);
    el.setAttribute('data-dsl', block.dsl);
    if (block.fenceSource) el.setAttribute('data-fence-source', JSON.stringify(block.fenceSource));
    if (block.label) {
        el.setAttribute('data-label', block.label);
    }
    el.title = t('拖入工作区即可使用这段积木');

    // 预览:在离屏工作区把 XML 建成真积木,克隆它的 SVG 过来。
    const view = document.createElement('div');
    view.className = 'gc-snip-view';
    el.appendChild(view);

    const Blockly = win().Blockly;
    let parsed: Element | null = null;
    if (Blockly) {
        const xml = snippetXml(block.dsl, ownerWorkspace);
        if (xml) {
            try { parsed = Blockly.Xml.textToDom(`<xml>${xml}</xml>`).firstElementChild as Element | null; }
            catch { parsed = null; }
        }
    }
    let rendered = false;
    if (parsed) {
        const thumb = drawBlock(Blockly, blocklyColours(), parsed);
        if (thumb) {
            const pad = 6;
            /*
             * 画多大就照 getBBox 的来。
             *
             * 别拿 block.getHeightWidth() 去卡它:量过,除了帽子块两者处处相等,而帽
             * 子块的 bbox 从 y=-16.5 起、正好高出那 16.5 —— 那是帽檐,它本来就凸在积
             * 木原点上面。拿 getHeightWidth 去 min 就等于把这段砍掉,而 viewBox 又是
             * 从 bbox 顶上开始的,砍掉的部分就从底下缺了一块。
             */
            const w = thumb.width + (pad * 2);
            const h = thumb.height + (pad * 2);
            const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            svg.setAttribute('class', 'gc-snip-svg');
            svg.setAttribute('viewBox', `${thumb.x - pad} ${thumb.y - pad} ${w} ${h}`);
            svg.setAttribute('preserveAspectRatio', 'xMinYMin meet');
            /*
             * 太大就等比缩,两边分开 clamp 不行。
             *
             * 分开卡的话显示比例和 viewBox 的比例对不上,`meet` 会把图缩到能塞进短边
             * 为止,另一边就空出一条 —— 这才是之前 C 形积木下面那片空白的来源。
             */
            const fit = Math.min(1, 240 / w, 220 / h);
            svg.style.width = `${Math.round(w * fit)}px`;
            svg.style.height = `${Math.round(h * fit)}px`;
            // 克隆再挂:drawBlock 是把节点搬出来的,原块还留在共享的离屏工作区里,
            // 搬走它的 SVG 会让那个工作区之后算尺寸时炸。
            svg.appendChild(thumb.node.cloneNode(true));
            thumb.dispose();
            view.appendChild(svg);
            rendered = true;
        }
    }

    if (!rendered) {
        const source = document.createElement('pre');
        source.textContent = block.dsl;
        view.appendChild(source);
        // Source fallback is not an error: it represents all roots, frames, notes and long chains.
        source.style.whiteSpace = 'pre-wrap';
        source.style.overflowWrap = 'anywhere';
        source.style.maxHeight = 'none';
    }

    // 删掉这一段。
    const remove = document.createElement('button');
    remove.className = 'gc-snip-x';
    remove.type = 'button';
    remove.title = t('移除这段积木');
    remove.textContent = '×';
    remove.addEventListener('pointerdown', e => e.stopPropagation());
    /*
     * 按下它不能让编辑区失焦。
     *
     * 失焦会把工具条收起来,那一行的高度从 26 变 0,底下的内容整体往上跳 —— 抬手时
     * 这个按钮已经不在指针底下了,click 根本不会触发,看上去就是"点了没反应,只是
     * 退出了编辑"。mousedown 上 preventDefault 能保住焦点,又不影响 click。
     */
    remove.addEventListener('mousedown', e => {
        e.preventDefault();
        e.stopPropagation();
    });
    remove.addEventListener('click', e => {
        e.preventDefault();
        e.stopPropagation();
        const host = el.parentElement;
        el.disposeSnippet();
        el.remove();
        host?.dispatchEvent(new CustomEvent('gc-snippet-changed', {bubbles: true}));
        changed();
    });
    el.appendChild(remove);

    const hint = document.createElement('span');
    hint.className = 'gc-snip-hint';
    hint.textContent = t('拖出以使用 →');
    el.appendChild(hint);

    // 拖出去用。
    el.addEventListener('pointerdown', e => {
        if (e.button !== 0) {
            return;
        }
        e.preventDefault();
        e.stopPropagation();
        cancelDrag();
        const prev = document.body.style.userSelect;
        let dragging = false;

        const svg = view.querySelector('svg');
        /*
         * 按下的地方在这段积木里的什么位置。
         *
         * 拖动的浮层按这个偏移跟手,松手时也按它换算落点 —— 积木就落在你看着的地方,
         * 而不是整个跑到鼠标右下角。
         */
        const art = (svg ?? el).getBoundingClientRect();
        const grab = {x: e.clientX - art.left, y: e.clientY - art.top};

        const ghost = document.createElement('div');
        ghost.className = 'gc-snip-ghost';
        if (svg) {
            ghost.appendChild(svg.cloneNode(true));
        }
        if (!svg) ghost.appendChild(view.cloneNode(true));
        const cleanup = (): void => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
            window.removeEventListener('pointercancel', cancel);
            window.removeEventListener('blur', cleanup);
            window.removeEventListener('keydown', key);
            ghost.remove();
            el.classList.remove('is-dragging');
            if (dragging) document.body.style.userSelect = prev;
            cancelDrag = () => undefined;
        };
        const move = (ev: PointerEvent): void => {
            if (ev.pointerId !== e.pointerId) return;
            if (!el.isConnected) { cleanup(); return; }
            if (!dragging && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) >= 5) {
                dragging = true;
                document.body.style.userSelect = 'none';
                el.classList.add('is-dragging');
                document.body.appendChild(ghost);
            }
            ghost.style.transform = `translate(${ev.clientX - grab.x}px, ${ev.clientY - grab.y}px)`;
        };
        const up = (ev: PointerEvent): void => {
            if (ev.pointerId !== e.pointerId) return;
            const shouldDrop = dragging && el.isConnected;
            cleanup();
            if (shouldDrop) dropIntoWorkspace(block.dsl, ev.clientX, ev.clientY, grab);
        };
        const cancel = (ev: PointerEvent): void => { if (ev.pointerId === e.pointerId) cleanup(); };
        const key = (ev: KeyboardEvent): void => { if (ev.key === 'Escape') cleanup(); };
        cancelDrag = cleanup;
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
        window.addEventListener('pointercancel', cancel);
        window.addEventListener('blur', cleanup);
        window.addEventListener('keydown', key);
    });

    return el;
};
