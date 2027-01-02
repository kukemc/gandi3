import {definePlugin} from '../types';
import {t, tm} from '@/i18n';

/**
 * 选择特定积木：框选、整批拖出、Ctrl 拖单块、按住 Alt 快捷复制。
 *
 * 照 2.0 的 code-batch-select 做，四件事：
 *
 * 1. 在空白处按住 Ctrl 拉一个框，框到的积木**当场亮起来**，松手就选中了。**能选串
 *    中间的**：A-B-C-D 里框住 B 和 C，拖 B 就只把 B、C 拖出来，A 自动接上 D。
 * 2. 按住 Ctrl 按在一块积木上：拖，就只把这一块拽出来，它下面的一串留在原地、上下
 *    自动接上；点一下不拖，就是把它加进（或移出）选择。
 * 3. 按住 Alt 拖：把拖的那块连同它下面的一串复制一份，拖走的是副本。已经框选过的话
 *    复制的是框选的那一批。
 * 4. 选中之后 Ctrl+C/V 复制粘贴、Delete 删除、右键菜单里也有。
 *
 * 关键在于**不自己算拖动**，而是猴补丁 Blockly.Gesture.prototype.startDraggingBlock_
 * ——在拖动真正开始的那一刻把该断的断开、该复制的复制掉，剩下的交给 Blockly 自己。
 * 我第一版自己监听 mousemove 挪块，结果是「看着在动，松手接不上」：Blockly 的连接
 * 判定、吸附高亮、撤销记录全都没走。
 *
 * 同样的道理，Ctrl 按在积木上时**不拦 mousedown**：让 Blockly 自己起手势，拖开了
 * 由上面那个补丁只拽一块；没拖开的，到 mouseup 自己判成「Ctrl 点一块」。gandi-blocks
 * 本来就不把带 Ctrl 的点击当积木点击（不会跑脚本），doBlockClick_ 的补丁只是兜底。
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

/** 在 Mac 上 Ctrl 的位置是 Command。 */
const isMac = /macintosh|mac os x/i.test(navigator.userAgent);
const ctrlOf = (e: MouseEvent | KeyboardEvent): boolean =>
    (isMac ? (e as Any).metaKey : (e as Any).ctrlKey) === true;

/** 选中 / 框到的积木挂的类；样子在下面那段 CSS 里。 */
const PICKED_CLASS = 'gandiBoxPicked';

/*
 * 选中的样子：描边 + 半透明，跟 2.0 的半透明一脉相承，白描边是为了在任何类别色上
 * 都能看出边界。不做大范围光晕 —— C 形积木的光会灌进里面把子积木糊掉。
 */
const STYLE = `
.${PICKED_CLASS} > .blocklyPath {
    fill-opacity: 0.5;
    stroke: #fff;
    stroke-width: 1.5px;
}
`;

export default definePlugin({
    id: 'code-batch-select',
    core: true,
    name: tm('选择特定积木'),
    description: tm('Ctrl 框选整批拖出、Ctrl 拖出单块，Alt 拖动复制'),
    credits: [tm('Gandi 2.0 的 code-batch-select')],
    setup(ctx) {
        const blockly = ctx.blockly as Any;
        if (!blockly?.Gesture?.prototype) {
            console.warn('[code-batch-select] 这个积木库里没有 Gesture');
            return;
        }

        let useCtrlBox = ctx.settings.get('ctrlBox', true);
        let useAltCopy = ctx.settings.get('altCopy', true);
        /*
         * 按住 Ctrl 拖一块没选过的 C 形积木时：'shell' 只拖外壳（肚子里的串留在原处顶替它），
         * 'whole' 连同肚子里的积木一起拖出（Gandi 2 的样子，#832）。下面接着的那串两种都留在原处。
         * 只管这一种拖法：框选后拖、Delete 都不看它。
         */
        let ctrlDragC: 'shell' | 'whole' = ctx.settings.get<string>('ctrlDragC', 'shell') === 'whole' ? 'whole' : 'shell';

        const style = document.createElement('style');
        style.textContent = STYLE;
        document.head.appendChild(style);

        /** 选中的那些块（可以是串中间的），以及它们属于哪个工作区。 */
        let picked: Any[] = [];
        let pickedWs: Any = null;
        let clipboard: Array<{xml: Element; x: number; y: number}> = [];
        /** 按下那一刻的修饰键，拖动开始时要用。 */
        let altDown = false;
        let ctrlDown = false;
        /**
         * 按下那一刻 Ctrl 是否真的按着（不像 ctrlDown，按在已选中的块上时也照记）。
         * Ctrl+Alt 一起按着拖：只复制当前这一块（GANDI-911）。
         */
        let ctrlHeld = false;

        /* --- 选中的样子 ---------------------------------------------------- */

        /*
         * 挂类，不用 addSelect()：那是 Blockly 的「当前选中」，同时只能有一个，拿它
         * 标记一批的话后一个会把前一个顶掉。
         */
        const mark = (block: Any, on: boolean): void => {
            block.svgGroup_?.classList.toggle(PICKED_CLASS, on);
            block.boxed = on;
            for (const child of block.childBlocks_ ?? []) {
                /*
                 * 只标输入里的影子块，不往下一块串下去。
                 *
                 * 判据是「是不是影子」，不是「有没有类别」：自制积木的调用块没有
                 * category_，接在下面的那块会被当成影子一起标上 —— 看着选中了，其实不在
                 * 选择里，拆开之后也没人再去摘它的样子。
                 */
                if (child.isShadow_ && child.svgGroup_) {
                    child.svgGroup_.classList.toggle(PICKED_CLASS, on);
                    child.boxed = on;
                }
            }
        };

        /*
         * 2.0 靠 Blockly.batchSelectedElements 这个全局跟积木库通气：形状是
         * [按 id 的积木表, 按 id 的框表]，积木库的 onKeyDown_ 看两张表都空才处理
         * Delete / Ctrl+C —— 选中了一批时那几个键归这个插件。
         *
         * 形状不能省：以前这里放的是积木数组，空选择时是 []，积木库一读 [0] 就是
         * undefined，Object.keys 直接抛，之后按 Delete 删选中的积木全都没反应。
         */
        const publish = (blocks: Any[]): void => {
            const byId: Record<string, Any> = {};
            for (const block of blocks) {
                byId[block.id] = block;
            }
            blockly.batchSelectedElements = [byId, {}];
        };

        const clearPicked = (): void => {
            for (const block of picked) {
                mark(block, false);
            }
            picked = [];
            pickedWs = null;
            publish([]);
        };

        /** 这块积木还在它的工作区里（换角色、清空、删除都会让选中的块变成死对象）。 */
        const alive = (block: Any): boolean =>
            Boolean(block?.workspace) && block.workspace.getBlockById?.(block.id) === block;

        /*
         * 用到选择集之前先把死掉的块剔掉。
         *
         * 换角色会把工作区清空重建，选中的块就成了没有工作区的死对象；不剔的话，再选
         * 新块会跟它们混在一起，拖动时对死块取坐标直接抛错，手势半途而废。
         */
        const prune = (): void => {
            if (!picked.some(block => !alive(block))) {
                return;
            }
            picked = picked.filter(alive);
            if (picked.length === 0) {
                pickedWs = null;
            }
            publish(picked);
        };

        const setPicked = (blocks: Any[], ws: Any): void => {
            clearPicked();
            const live = blocks.filter(alive);
            for (const block of live) {
                mark(block, true);
            }
            picked = live;
            pickedWs = live.length ? ws : null;
            publish(live);
        };
        publish([]);
        /** 给别的模块（粘贴 DSL）用：把一批新积木设成当前选择。 */
        blockly.pickBlocks = (blocks: Any[], ws: Any): void => setPicked(blocks, ws);

        /** Ctrl 点一块：在选择里就拿出来，不在就加进去。换了工作区就从头选。 */
        const togglePicked = (block: Any, ws: Any): void => {
            prune();
            if (block.boxed) {
                setPicked(picked.filter(b => b.id !== block.id), ws);
                return;
            }
            const base = pickedWs === ws ? picked : [];
            setPicked([...base, block], ws);
        };

        /* --- 工作区 -------------------------------------------------------- */

        const workspaceAt = (target: EventTarget | null): Any => {
            const host = (target as Element | null)?.closest?.('.injectionDiv');
            if (!host) {
                return null;
            }
            const db = blockly.Workspace?.WorkspaceDB_ ?? {};
            for (const key of Object.keys(db)) {
                const ws = db[key];
                if (!ws.isFlyout && ws.getInjectionDiv?.() === host) {
                    return ws;
                }
            }
            return null;
        };

        /**
         * 按下的地方压着哪块积木（可拖的那块；按在影子块上算它外面那块）。
         *
         * 积木栏里的不算：那里按住 Ctrl 拖出来的就是普通的一块，插件不插手。
         */
        const blockUnder = (target: EventTarget | null, ws: Any): Any => {
            const el = target as Element | null;
            if (!el?.closest || el.closest('.blocklyFlyout')) {
                return null;
            }
            const id = el.closest('.blocklyDraggable')?.getAttribute('data-id');
            const block = id ? ws?.getBlockById?.(id) : null;
            return block && !block.isShadow_ ? block : null;
        };

        /**
         * 一串里，从 block 往下数、最后一个还在选中集合里的那块，它的下一块。
         *
         * 复制和断开都要知道「这一段到哪儿为止」。
         */
        const endNextOf = (block: Any, inSet: Any[]): Any => {
            let cur = block;
            for (;;) {
                const next = cur.nextConnection?.targetConnection?.sourceBlock_;
                if (!next || !inSet.some((b: Any) => b.id === next.id)) {
                    break;
                }
                cur = next;
            }
            return cur.getNextBlock?.() ?? null;
        };

        /* --- 框选 ---------------------------------------------------------- */

        /** 每块积木在屏幕上的矩形，拉框开始时量一次；框拉着的时候积木不会动。 */
        interface Cell {
            block: Any;
            left: number;
            top: number;
            right: number;
            bottom: number;
            /** C 形积木（带语句口）的轮廓：肚子是空的，框只压在肚子里不算碰到它。 */
            shape: SVGGeometryElement | null;
        }

        let boxing: {
            ws: Any; el: HTMLDivElement; x: number; y: number;
            cells: Cell[]; lit: Set<Any>; frame: number;
            last: {x: number; y: number};
            /** 量矩形时工作区的平移和缩放：拉框中途滚轮滚动了，矩形要跟着挪。 */
            ref: {x: number; y: number; scale: number};
        } | null = null;
        /** 按下时是不是落在已经选中的块上 —— 那样就该拖，不是重新框。 */
        let downOnPicked = false;
        /** 按下了但还没定性的那一次：拖开了算框选，没拖开算点选。 */
        let pending: {ws: Any; x: number; y: number} | null = null;
        /**
         * 按住 Ctrl 按在了哪块积木上，以及按下的位置。
         *
         * 这一次不拦事件，交给 Blockly 起手势：拖开了 startDraggingBlock_ 只拽这一块
         * （它会把这里清掉）；到 mouseup 还在、又没挪动，就是「Ctrl 点一块」，加进 /
         * 移出选择。
         */
        let ctrlClick: {block: Any; ws: Any; x: number; y: number} | null = null;
        /**
         * 刚由 Ctrl 点选处理过的那一下，Blockly 自己的 doBlockClick_ 要跳过。
         *
         * gandi-blocks 本来就不把带修饰键的点击当积木点击
         * （isDisableBlockClickWithKeyCode），这个开关只是兜底：万一哪天它放行了，
         * 这一下也不能变成「点积木运行脚本」。
         */
        let swallowClick = false;

        /**
         * 量一遍这个工作区里每块积木在屏幕上的矩形。
         *
         * 判据是**框碰到积木就算**，不是「积木的中心落在框里」。中心点法实际上等于
         * 要求盖住一半，而那条线在屏幕上看不见：框角明明压着一块积木，它偏不亮，只
         * 能一遍遍重拉。
         *
         * 底下要减掉一个连接凸起的高度。相邻两块的矩形本来是重叠的 —— 上一块底下
         * 那个凸起画进了下一块的范围里（实测一串 wait 积木重叠 6px，正好是
         * NOTCH_HEIGHT × 缩放）。不减的话，想框住 B 和 C 就得把框拉过 B 的顶边，而
         * 那里已经是 A 的凸起，A 和 D 会一起被框进来，「从一串里挑出几块」这件事就
         * 做不成了。减掉之后相邻两块严丝合缝地挨着，各归各的，两条都成立。
         *
         * 在视口外被裁掉（不在 DOM 里）的积木量出来是 0×0，它们不在屏幕上，也就
         * 框不到，跳过。
         */
        const measure = (ws: Any): Cell[] => {
            const cells: Cell[] = [];
            const notch = (blockly.BlockSvg?.NOTCH_HEIGHT ?? 8) * (ws.scale ?? 1);
            for (const block of ws.getAllBlocks()) {
                if (block.isShadow_ || block.isInsertionMarker?.()) {
                    continue;
                }
                const svg = block.svgPath_;
                if (!svg) {
                    continue;
                }
                const b = svg.getBoundingClientRect();
                if (b.width === 0 && b.height === 0) {
                    continue;
                }
                // 圆形积木和收尾积木（「停止全部」）底下本来就没有凸起。
                const bottom = block.nextConnection ? b.bottom - notch : b.bottom;
                if (bottom <= b.top) {
                    continue;
                }
                const hollow = block.inputList?.some((input: Any) =>
                    input.type === blockly.NEXT_STATEMENT);
                cells.push({
                    block, left: b.left, top: b.top, right: b.right, bottom,
                    shape: hollow && typeof svg.isPointInFill === 'function' ? svg : null
                });
            }
            return cells;
        };

        /**
         * C 形积木：框里有没有压到它**真正画出来的部分**（头、左边的脊、底下那条臂）。
         *
         * 它的包围盒把肚子也圈进去了，拿矩形判的话框在肚子里的空白处、或只压着肚子里的
         * 积木，C 形积木自己也跟着亮。这里在框和包围盒的重叠区里撒点，问路径的填充
         * 区域。点要换到路径自己的坐标系，用此刻的屏幕矩阵 —— 滚动了也是对的。
         */
        const touchesShape = (
            c: Cell, dx: number, dy: number,
            left: number, top: number, right: number, bottom: number
        ): boolean => {
            const shape = c.shape;
            const ctm = shape?.getScreenCTM?.();
            if (!shape || !ctm) {
                return true;
            }
            const x0 = Math.max(left, c.left + dx);
            const x1 = Math.min(right, c.right + dx);
            const y0 = Math.max(top, c.top + dy);
            const y1 = Math.min(bottom, c.bottom + dy);
            // 整块都在框里：不必撒点。
            if (left <= c.left + dx && right >= c.right + dx &&
                top <= c.top + dy && bottom >= c.bottom + dy) {
                return true;
            }
            const step = Math.max(3, Math.sqrt(((x1 - x0) * (y1 - y0)) / 900));
            const inv = ctm.inverse();
            for (let y = y0 + Math.min(step / 2, (y1 - y0) / 2); y <= y1; y += step) {
                for (let x = x0 + Math.min(step / 2, (x1 - x0) / 2); x <= x1; x += step) {
                    const p = new DOMPoint(x, y).matrixTransform(inv);
                    if (shape.isPointInFill(p)) {
                        return true;
                    }
                }
            }
            return false;
        };

        /**
         * 被框到的积木连同它里面的积木：输入槽里的积木、C 形积木肚子里的整串。
         *
         * 不含它**下面**接着的那一块 —— 那是串里的下一块，不是它的内部。影子块不进选择
         * （mark 会把它们跟着宿主一起亮），也不会被拖走。沿 next 走成循环，几千块一串不爆栈。
         */
        const withInner = (blocks: Any[]): Any[] => {
            const seen = new Set<Any>();
            const todo = [...blocks];
            while (todo.length) {
                const block = todo.pop();
                if (seen.has(block)) {
                    continue;
                }
                seen.add(block);
                for (const input of block.inputList ?? []) {
                    let cur = input.connection?.targetBlock?.();
                    /*
                     * 走到底，不能碰到已经在集合里的块就停：框直接压到了肚子里的前几块时，
                     * 它们先被收进来了，从它们往后的那几块（含 C 形积木下面接着的）
                     * 就再也走不到，选中的 C 形积木里面总有几块漏掉。
                     */
                    while (cur) {
                        if (!cur.isShadow_ && !seen.has(cur)) {
                            todo.push(cur);
                        }
                        cur = cur.getNextBlock?.();
                    }
                }
            }
            return [...seen];
        };

        /** 此刻框住了哪些块。 */
        const inBox = (): Any[] => {
            if (!boxing) {
                return [];
            }
            const left = Math.min(boxing.x, boxing.last.x);
            const right = Math.max(boxing.x, boxing.last.x);
            const top = Math.min(boxing.y, boxing.last.y);
            const bottom = Math.max(boxing.y, boxing.last.y);
            if (right - left < 4 && bottom - top < 4) {
                return [];
            }
            /*
             * 拉框拉到一半滚了滚轮：积木动了、框没动。缩放变了就重量，只是平移就把量好的
             * 矩形整体挪过去。不跟的话框到的是滚之前那一屏的位置，多出一块、少掉一块，
             * 多出来的那块还会亮着。
             */
            const ws = boxing.ws;
            if ((ws.scale ?? 1) !== boxing.ref.scale) {
                boxing.cells = measure(ws);
                boxing.ref = {x: ws.scrollX ?? 0, y: ws.scrollY ?? 0, scale: ws.scale ?? 1};
            }
            const dx = (ws.scrollX ?? 0) - boxing.ref.x;
            const dy = (ws.scrollY ?? 0) - boxing.ref.y;
            // 真的重叠才算，光是边贴着边不算 —— 框边正落在两块之间时不该两块都亮。
            const hit = boxing.cells
                .filter(c => c.left + dx < right && left < c.right + dx &&
                    c.top + dy < bottom && top < c.bottom + dy &&
                    (!c.shape || touchesShape(c, dx, dy, left, top, right, bottom)))
                .map(c => c.block);
            return withInner(hit);
        };

        /** 拉框中途被打断（窗口失焦、松手事件丢了）：摘掉亮着的块，不留残影。 */
        const abortBox = (): void => {
            pending = null;
            if (!boxing) {
                return;
            }
            if (boxing.frame) {
                cancelAnimationFrame(boxing.frame);
            }
            for (const block of boxing.lit) {
                mark(block, false);
            }
            boxing.el.remove();
            boxing = null;
        };

        /**
         * 框拉到哪儿，哪儿的积木就亮起来。
         *
         * 一帧算一次：mousemove 一秒能来上百次，每次都遍历一遍积木不值当。进框的
         * 挂类、出框的摘掉，其余不动 —— 一次只改几块，几千块的工作区也不卡。
         */
        const relight = (): void => {
            if (!boxing) {
                return;
            }
            boxing.frame = 0;
            const now = new Set<Any>(inBox());
            for (const block of boxing.lit) {
                if (!now.has(block)) {
                    mark(block, false);
                }
            }
            for (const block of now) {
                if (!boxing.lit.has(block)) {
                    mark(block, true);
                }
            }
            boxing.lit = now;
        };

        const onDown = (e: MouseEvent): void => {
            // 上一次拉框的松手事件丢了（松在窗口外之类）的话，先把残影收掉。
            abortBox();
            altDown = e.altKey;
            ctrlHeld = ctrlOf(e);
            ctrlClick = null;
            prune();
            /*
             * 落在已经框选的块上时，Ctrl 不算「重新框选」。
             *
             * 2.0 那边也是这么判的（e.target.tooltip.boxed）—— 否则想拖这一批的人
             * 一按 Ctrl 就把选择清了。
             */
            const hit = (e.target as Any)?.tooltip;
            downOnPicked = Boolean(hit?.boxed);
            ctrlDown = downOnPicked ? false : ctrlOf(e);

            /*
             * 没按 Ctrl、又没点在选中的块上 —— 那就是「不要这批了」。
             *
             * 不清的话选择会一直留着：用户在别处点了几下、以为早就取消了，回头随手
             * 拖一块积木，结果把上次框的那一批全带走了。
             */
            if (!ctrlOf(e) && !downOnPicked && picked.length > 0) {
                clearPicked();
            }
            if (e.button !== 0 || !useCtrlBox || !ctrlOf(e)) {
                return;
            }
            const ws = workspaceAt(e.target);
            if (!ws) {
                return;
            }
            /*
             * Ctrl 按在积木上：不拦，让 Blockly 起手势。
             *
             * 拖开了是「只拽这一块」（startDraggingBlock_ 那边看 ctrlDown），没拖开
             * 是「加进 / 移出选择」（doBlockClick_ 那边看 ctrlClick）。按在已选中的
             * 块上拖，拖的是整批，那是 startDraggingBlock_ 里 boxed 那一支。
             */
            const block = blockUnder(e.target, ws);
            if (block) {
                ctrlClick = {block, ws, x: e.clientX, y: e.clientY};
                return;
            }
            if (downOnPicked) {
                return;
            }
            /*
             * 按在空白处：先别急着决定是「点一下清空」还是「拉框」。
             *
             * 记下起点，等 onMove 看真的拖开了才算框选；没拖开就在 onUp 里当点击
             * 处理（清空选择）。
             */
            pending = {ws, x: e.clientX, y: e.clientY};
            e.preventDefault();
            e.stopPropagation();
        };

        const onMove = (e: MouseEvent): void => {
            if ((pending || boxing) && e.buttons === 0) {
                // 鼠标早松开了、mouseup 却没来：就在这里收尾，别让框一直跟着鼠标走。
                onUp(e);
                return;
            }
            if (pending && !boxing) {
                // 拖开 4px 才算框选，否则算点一下。
                if (Math.abs(e.clientX - pending.x) < 4 &&
                    Math.abs(e.clientY - pending.y) < 4) {
                    return;
                }
                clearPicked();
                const box = document.createElement('div');
                box.style.cssText = [
                    'position:fixed', 'z-index:9999', 'pointer-events:none',
                    'border:1px solid var(--g-accent, #4c97ff)',
                    'background:rgba(76,151,255,0.14)',
                    `left:${pending.x}px`, `top:${pending.y}px`, 'width:0;height:0'
                ].join(';');
                document.body.appendChild(box);
                boxing = {
                    ws: pending.ws, el: box, x: pending.x, y: pending.y,
                    cells: measure(pending.ws), lit: new Set(), frame: 0,
                    last: {x: e.clientX, y: e.clientY},
                    ref: {x: pending.ws.scrollX ?? 0, y: pending.ws.scrollY ?? 0,
                        scale: pending.ws.scale ?? 1}
                };
            }
            if (!boxing) {
                return;
            }
            boxing.last = {x: e.clientX, y: e.clientY};
            boxing.el.style.left = `${Math.min(boxing.x, e.clientX)}px`;
            boxing.el.style.top = `${Math.min(boxing.y, e.clientY)}px`;
            boxing.el.style.width = `${Math.abs(e.clientX - boxing.x)}px`;
            boxing.el.style.height = `${Math.abs(e.clientY - boxing.y)}px`;
            if (!boxing.frame) {
                boxing.frame = requestAnimationFrame(relight);
            }
            e.preventDefault();
        };

        /** 拉着框滚滚轮：积木动了，下一帧按新位置重新算亮哪些。 */
        const onWheel = (): void => {
            if (boxing && !boxing.frame) {
                boxing.frame = requestAnimationFrame(relight);
            }
        };

        const onUp = (e: MouseEvent): void => {
            ctrlDown = false;
            if (ctrlClick) {
                /*
                 * Ctrl 按在积木上、到抬起都没拖开：加进 / 移出选择。
                 *
                 * 拖开了的话 startDraggingBlock_ 早把 ctrlClick 清了，走不到这儿。
                 * 4px 跟框选那边一个口径。
                 */
                const hit = ctrlClick;
                ctrlClick = null;
                if (useCtrlBox && Math.abs(e.clientX - hit.x) < 4 &&
                    Math.abs(e.clientY - hit.y) < 4) {
                    togglePicked(hit.block, hit.ws);
                    // Blockly 的 mouseup 在这之后才到（它挂在冒泡阶段）。
                    swallowClick = true;
                    setTimeout(() => {
                        swallowClick = false;
                    }, 0);
                }
            }
            if (pending && !boxing) {
                // 空白处按下又抬起、中间没拖开：清空选择。
                clearPicked();
                pending = null;
                e.preventDefault();
                return;
            }
            pending = null;
            if (!boxing) {
                return;
            }
            const {ws, el} = boxing;
            if (boxing.frame) {
                cancelAnimationFrame(boxing.frame);
            }
            boxing.last = {x: e.clientX, y: e.clientY};
            /*
             * 收框住的块，不只是顶层的 —— 这是这个插件的意义所在：能从一串中间
             * 挑出几块。只取顶层的话「框住 B 和 C」根本表达不出来。
             */
            const hits = inBox();
            for (const block of boxing.lit) {
                mark(block, false);
            }
            el.remove();
            boxing = null;
            setPicked(hits, ws);
            e.preventDefault();
        };

        /* --- 拖动：从串中间抽出来 ------------------------------------------ */

        /**
         * 选中集合里 target 所在那一段的头：一路往上，父块也选中的就继续。
         *
         * 抓的可能是一段中间或末尾的那块，也可能是选中的 C 形积木肚子里的一块。
         */
        const headOf = (target: Any): Any => {
            let head = target;
            for (;;) {
                const parent = head.getParent?.();
                if (!parent || !picked.some(b => b.id === parent.id)) {
                    return head;
                }
                head = parent;
            }
        };

        /** 这棵子树里（含串里往后的块、输入、肚子）有没有块在 inSet 里。 */
        const touches = (root: Any, inSet: (b: Any) => boolean): boolean =>
            root.getDescendants(false).some((b: Any) => !b.isShadow_ && inSet(b));

        /**
         * 这个语句口里接的、该在「去掉壳」时留下来的那串（没有就是 null）。
         *
         * 影子块不算：自制积木的定义把原型块当影子插在一个语句口里（custom_block），它是
         * 定义的一部分，不是肚子里的串。当成串摘出来，原型就成了工作区上一块孤零零的影子
         * —— 拖不动、选不中、删不掉，VM 那边还多出一个积木定义。
         */
        const liftableKid = (input: Any, inSet: (b: Any) => boolean): Any => {
            if (input.type !== blockly.NEXT_STATEMENT) {
                return null;
            }
            const kid = input.connection?.targetBlock?.();
            return kid && !kid.isShadow_ && !touches(kid, inSet) ? kid : null;
        };

        /**
         * 把一段（沿 next 连着的几块）从串里摘出来，上下接上。
         *
         * C 形积木只拽它自己：肚子里没被选的那些串不跟着走，也不跟着删，留在这一段原来的
         * 位置上，按原来的先后接进上下之间 —— 选中的 C 形积木只是「去掉这个壳」。肚子里
         * 有块被选中的，那一串仍然留在壳里跟着走（选择是它们自己的）。
         */
        const cutSegment = (segment: Any[], inSet: (b: Any) => boolean): void => {
            const head = segment[0];
            const last = segment[segment.length - 1];
            const lifted: Any[] = [];
            for (const member of segment) {
                for (const input of member.inputList ?? []) {
                    const kid = liftableKid(input, inSet);
                    if (kid) {
                        lifted.push(kid);
                    }
                }
            }
            const xy = head.getRelativeToSurfaceXY();
            const above = head.previousConnection?.isConnected() ?
                head.previousConnection.targetConnection : null;
            for (const kid of lifted) {
                kid.unplug(false);
            }
            // 先记下尾巴下面接的是谁，再断开头上面的。
            const below = last.getNextBlock();
            let belowConn = null;
            if (below) {
                belowConn = last.nextConnection.targetConnection;
                belowConn.disconnect();
            }
            if (above) {
                head.previousConnection.disconnect();
                // 上家和下家能接上就接上 —— A 接 D。
                if (belowConn && above.checkType_(belowConn)) {
                    above.connect(belowConn);
                }
            }
            if (lifted.length === 0) {
                return;
            }
            if (above) {
                // 倒着接：每一串都插在上家和已经接好的后面之间，最后先后次序不变。
                for (const kid of lifted.slice().reverse()) {
                    above.connect(kid.previousConnection);
                }
                return;
            }
            // 它本来是一串的头：肚子里的串顶替它的位置，它下面那串接在最后面。
            let tail: Any = null;
            for (const kid of lifted) {
                if (!tail) {
                    const at = kid.getRelativeToSurfaceXY();
                    kid.moveBy(xy.x - at.x, xy.y - at.y);
                } else {
                    tail.connect(kid.previousConnection);
                }
                tail = kid.lastConnectionInStack();
            }
            if (below && tail && below.previousConnection && tail.checkType_(below.previousConnection)) {
                tail.connect(below.previousConnection);
            }
        };

        const disconnectPrev = (block: Any): void => {
            if (block.previousConnection?.isConnected()) {
                block.previousConnection.disconnect();
            }
        };
        const disconnectNext = (block: Any): void => {
            if (block.nextConnection?.isConnected()) {
                block.nextConnection.disconnect();
            }
        };

        /**
         * 把选中的积木从工作区的连接里摘出来（移动整批选择时用），没选中的留在原处并接好。
         *
         * 一条链（顶层的一串，或 C 形积木某个语句口里的一串）逐块看：
         * - 没选中的留下；它语句口里的串照样处理，留下的部分仍在口里。
         * - 选中的拿走；它语句口里留下的部分从口里拿出来，顶替它在这条链里的位置。
         *   于是「选中外层 C 形积木和它里面深处的一块、中间夹着的没选」时，夹着的那些
         *   不会跟着外壳走，而是留在原处、和上下接起来（GANDI-911 第 4 条）。
         * 相邻且都选中的块之间、选中的 C 形积木和它语句口里第一块（也选中）之间不断开，
         * 它们作为一整段一起走。
         * 选中的圆形积木：外面那块没选中就单独摘出来（原来的输入口会补回影子）。
         *
         * 返回留下的那一串（按先后），以及拿走的那些块。
         */
        const extractChain = (
            first: Any, inSet: (b: Any) => boolean, taken: Any[]
        ): Any[] => {
            const nodes: Any[] = [];
            for (let cur = first; cur; cur = cur.getNextBlock?.()) {
                nodes.push(cur);
            }
            const kept: Any[] = [];
            for (const node of nodes) {
                const sel = !node.isShadow_ && inSet(node);
                const lifted: Any[] = [];
                for (const input of node.inputList ?? []) {
                    const conn = input.connection;
                    const kid = conn?.targetBlock?.();
                    if (!kid) {
                        continue;
                    }
                    if (input.type === blockly.NEXT_STATEMENT) {
                        if (kid.isShadow_) {
                            continue;
                        }
                        const sub = extractChain(kid, inSet, taken);
                        if (sel && sub.length) {
                            // 留下的那串从壳里拿出来
                            if (sub[0].previousConnection?.isConnected()) {
                                sub[0].previousConnection.disconnect();
                            }
                            lifted.push(...sub);
                        } else if (!sel && sub.length && sub[0] !== kid) {
                            // 原来口里的第一块被拿走了，留下的第一块接回口里
                            if (conn.isConnected()) {
                                conn.disconnect();
                            }
                            conn.connect(sub[0].previousConnection);
                        } else if (!sel && sub.length === 0 && conn.isConnected()) {
                            conn.disconnect();
                        }
                    } else if (input.type === blockly.INPUT_VALUE && !sel &&
                        !kid.isShadow_ && inSet(kid)) {
                        kid.outputConnection.disconnect();
                        taken.push(kid);
                        // 里面还套着的选中圆形积木
                        extractReporters(kid, inSet, taken);
                    } else if (!kid.isShadow_) {
                        extractReporters(kid, inSet, taken);
                    }
                }
                if (sel) {
                    taken.push(node);
                    kept.push(...lifted);
                } else {
                    kept.push(node);
                }
            }
            // 拿走的块：和前后没选中的断开；语句口里第一块若选中则留在壳里。
            for (const node of nodes) {
                if (node.isShadow_ || !inSet(node)) {
                    continue;
                }
                const next = node.getNextBlock?.();
                if (next && !inSet(next)) {
                    disconnectNext(node);
                }
                const parent = node.getParent?.();
                if (parent && node.previousConnection?.isConnected() && !inSet(parent)) {
                    disconnectPrev(node);
                }
            }
            // 留下的按先后接起来
            for (let i = 0; i + 1 < kept.length; i++) {
                const a = kept[i];
                const b = kept[i + 1];
                if (a.getNextBlock?.() === b) {
                    continue;
                }
                disconnectNext(a);
                disconnectPrev(b);
                if (a.nextConnection && b.previousConnection &&
                    a.nextConnection.checkType_(b.previousConnection)) {
                    a.nextConnection.connect(b.previousConnection);
                }
            }
            return kept;
        };

        /** 圆形积木内部输入口里选中的圆形积木，单独摘出来。 */
        const extractReporters = (block: Any, inSet: (b: Any) => boolean, taken: Any[]): void => {
            for (const input of block.inputList ?? []) {
                const kid = input.connection?.targetBlock?.();
                if (!kid || kid.isShadow_ || input.type !== blockly.INPUT_VALUE) {
                    continue;
                }
                if (inSet(kid)) {
                    kid.outputConnection.disconnect();
                    taken.push(kid);
                }
                extractReporters(kid, inSet, taken);
            }
        };

        /**
         * 选中集合里的「段头」：自己选中，且不是接着另一块选中的积木
         * （串里上一块、或语句口所属的 C 形积木、或输入口所属的积木）。
         */
        const pieceRoots = (blocks: Any[], inSet: (b: Any) => boolean): Any[] =>
            blocks.filter(b => {
                const parent = b.getParent?.();
                if (!parent || !inSet(parent)) {
                    return true;
                }
                return false;
            });

        /**
         * 把选中的那几段从各自的串里摘出来，并把上下接上；返回 target 所在那一段的头。
         *
         * 照 2.0 的 draggingBatchedElements：拖走 B、C 之后 A 自动连上 D。选中的 C 形
         * 积木里没选中的部分留在原处顶替它（见 extractChain）。
         */
        const detachPicked = (target: Any): Any => {
            const ws = target.workspace;
            const inSet = (b: Any): boolean => picked.some(x => x.id === b.id);
            const tops = ws.getTopBlocks(false).filter((b: Any) => !b.isShadow_);
            for (const top of tops) {
                // 顶层的圆形积木本身
                const kept = extractChain(top, inSet, []);
                if (kept.length && kept[0] !== top && !kept[0].getParent?.()) {
                    const at = top.getRelativeToSurfaceXY();
                    const now = kept[0].getRelativeToSurfaceXY();
                    kept[0].moveBy(at.x - now.x, at.y - now.y);
                }
            }
            // 顶层就是一块被选中的圆形积木：它本来就没有上家，不用动。
            const roots = pieceRoots(picked.filter(alive), inSet);
            const lead = headOf(target);
            const at = lead.getRelativeToSurfaceXY();
            following = roots.filter(h => h.id !== lead.id).map(h => ({
                block: h,
                dx: h.getRelativeToSurfaceXY().x - at.x,
                dy: h.getRelativeToSurfaceXY().y - at.y
            }));
            leader = lead;
            return lead;
        };

        /** 拖动时跟着走的其余几段。 */
        let following: Array<{block: Any; dx: number; dy: number}> = [];
        let leader: Any = null;
        let followTimer = 0;
        let deletePicked: () => void = () => {};

        const moveOthers = (): void => {
            if (!leader || following.length === 0) {
                followTimer = 0;
                return;
            }
            const at = leader.getRelativeToSurfaceXY();
            for (const row of following) {
                /*
                 * 跟着走的那一段要是被吸到了正在拖的这一段（或另一段跟着走的）上 ——
                 * 比如复制出来的空 C 形外壳比原来矮，底下的接口正好凑到原来在肚子里的
                 * 那块副本旁边 —— 就拆开：这一批各段之间原来没有的连接不该凭空出现，
                 * 而且接着的块 moveBy 会挪不动甚至挪错。吸到工作区里别的积木上则不动它，
                 * 那是用户放下时的连接。
                 */
                const parent = row.block.getParent?.();
                if (parent) {
                    const root = row.block.getRootBlock?.();
                    const ours = root === leader || following.some(o => o.block === root);
                    if (!ours) {
                        continue;
                    }
                    if (row.block.outputConnection?.isConnected()) {
                        row.block.outputConnection.disconnect();
                    } else {
                        disconnectPrev(row.block);
                    }
                }
                const now = row.block.getRelativeToSurfaceXY();
                row.block.moveBy(
                    at.x + row.dx - now.x,
                    at.y + row.dy - now.y
                );
            }
            followTimer = requestAnimationFrame(moveOthers);
        };

        const stopFollowing = (): void => {
            /*
             * Blockly 只知道它手里拖着的 leader。拖到积木栏时 leader 会先被
             * BlockDragger 删除，跟随移动的其它选中段则不会收到删除通知。
             * 这时复用批量删除入口，把同一选择里的剩余积木一起删掉。正常放回
             * 工作区时 leader 仍然有 workspace，不会走这条分支。
             */
            const leaderWasDeleted = Boolean(leader && !leader.workspace);
            if (leaderWasDeleted && following.length) {
                deletePicked();
            }
            if (followTimer) {
                cancelAnimationFrame(followTimer);
                followTimer = 0;
            }
            /*
             * 跟着走的那几段也是「放下」的：落在代码框里就归那个框，拖出框就离开。
             * Blockly 只替 gesture 手里那一段做这件事（BlockDragger.endBlockDrag）。
             * 这里先于 Blockly 收尾，还在同一个事件组里，一次撤销全回去。
             */
            const ws = leader?.workspace;
            if (following.length && ws?.updateFrameMembership) {
                ws.updateFrameMembership(following.map(row => row.block));
            }
            if (following.length && leader && !leaderWasDeleted) {
                const lead = leader;
                const rows = following;
                const group = blockly.Events.getGroup();
                setTimeout(() => unsnapFollowers(lead, rows, group), (blockly.BUMP_DELAY ?? 0) + 10);
            }
            following = [];
            leader = null;
        };

        /**
         * 放下之后 Blockly 才给手里那一段找连接：空壳 C 形积木比原来矮，原来在它肚子里、
         * 跟着走的那一段副本可能正好被吸进壳里或接在它下面。跟着走的各段一开始彼此
         * 就是分开的段，放下时也不该互相接上；接上了就拆开，放回原来的相对位置。
         * 接到工作区里别的积木上则保留。
         */
        const unsnapFollowers = (
            lead: Any, rows: Array<{block: Any; dx: number; dy: number}>, group: Any
        ): void => {
            if (!lead?.workspace) {
                return;
            }
            const roots = new Set<Any>([lead, ...rows.map(r => r.block)]);
            const at = lead.getRelativeToSurfaceXY();
            let changed = false;
            for (const row of rows) {
                const b = row.block;
                if (!b.workspace || !b.getParent?.()) {
                    continue;
                }
                const root = b.getRootBlock?.();
                if (!roots.has(root) || root === b) {
                    continue;
                }
                if (!changed && group && !blockly.Events.getGroup()) {
                    blockly.Events.setGroup(group);
                }
                changed = true;
                if (b.outputConnection?.isConnected()) {
                    b.outputConnection.disconnect();
                } else {
                    disconnectPrev(b);
                }
                const now = b.getRelativeToSurfaceXY();
                b.moveBy(at.x + row.dx - now.x, at.y + row.dy - now.y);
            }
            if (changed && group && blockly.Events.getGroup() === group) {
                blockly.Events.setGroup(false);
            }
        };

        /**
         * 只复制这一块本身：不带下面接着的，也不带 C 形积木语句口里的串；输入槽里的
         * 圆形积木和影子照旧带上。
         */
        const copyShell = (src: Any, ws: Any): Any => {
            const next = src.getNextBlock?.();
            const xml = blockly.Xml.blockToDom(src, true, next ? next.id : '__gandi_none__', true);
            for (const child of Array.from(xml.children ?? []) as Element[]) {
                const tag = child.tagName.toLowerCase();
                if (tag === 'statement' || tag === 'next') {
                    xml.removeChild(child);
                }
            }
            const fresh = blockly.Xml.domToBlock(xml, ws);
            blockly.scratchBlocksUtils?.changeObscuredShadowIds?.(fresh);
            const xy = src.getRelativeToSurfaceXY();
            const at = fresh.getRelativeToSurfaceXY();
            fresh.moveBy(xy.x - at.x, xy.y - at.y);
            return fresh;
        };

        /**
         * 复制整批选中的积木，只复制选中的那些：
         * - 下一块也选中才接着复制；
         * - C 形积木语句口里的串只复制其中选中的部分，中间没选中的夹层不复制，
         *   夹层后面选中的积木单独作为一份副本，停在它原来相对的位置；
         * - 输入槽里的圆形积木跟着所属积木一起复制。
         * 返回各份副本的段头，以及原积木 -> 副本 的对照。
         */
        const copySelection = (ws: Any): {roots: Any[]; map: Map<Any, Any>} => {
            const live = picked.filter(alive);
            const inSet = (b: Any): boolean => live.some(x => x.id === b.id);
            const map = new Map<Any, Any>();
            blockly.Events.disable();
            try {
                for (const src of live) {
                    map.set(src, copyShell(src, ws));
                }
            } finally {
                blockly.Events.enable();
            }
            const roots: Any[] = [];
            for (const src of live) {
                const copy = map.get(src);
                const next = src.getNextBlock?.();
                if (next && inSet(next) && map.has(next) && copy.nextConnection) {
                    copy.nextConnection.connect(map.get(next).previousConnection);
                }
                let attached = false;
                const parent = src.getParent?.();
                if (parent && inSet(parent)) {
                    if (src.outputConnection) {
                        // 输入槽里的圆形积木已经随所属积木复制了一份，这一份多余
                        copy.dispose?.(false);
                        map.delete(src);
                        continue;
                    }
                    const prevConn = src.previousConnection?.targetConnection;
                    const parentCopy = map.get(parent);
                    if (prevConn && parentCopy) {
                        if (prevConn === parent.nextConnection) {
                            attached = true;
                        } else {
                            const input = (parent.inputList ?? []).find((i: Any) => i.connection === prevConn);
                            if (input && input.type === blockly.NEXT_STATEMENT) {
                                const target = parentCopy.getInput?.(input.name)?.connection;
                                if (target && !target.isConnected()) {
                                    target.connect(copy.previousConnection);
                                }
                                attached = true;
                            }
                        }
                    }
                }
                if (!attached) {
                    roots.push(copy);
                }
            }
            for (const copy of map.values()) {
                if (blockly.Events.isEnabled()) {
                    blockly.Events.fire(new blockly.Events.BlockCreate(copy));
                }
            }
            return {roots, map};
        };

        /* --- 猴补丁：拖动开始的那一刻 -------------------------------------- */

        const origStart = blockly.Gesture.prototype.startDraggingBlock_;
        blockly.Gesture.prototype.startDraggingBlock_ = function (
            this: Any, ...args: Any[]
        ) {
            // 拖开了就不是点击，Ctrl 点选那一支作废。
            ctrlClick = null;
            prune();
            let block = this.targetBlock_;
            let detachedSources: Array<{block: Any; frame: Any}> | null = null;
            if (block && !this.flyout_) {
                if (!blockly.Events.getGroup()) {
                    // 这一整趟算一次操作，撤销时一起回去。
                    blockly.Events.setGroup(true);
                }
                // A visible DSL target owns Alt as an identity-preserving MOVE request.
                // Do not create a copy before its pre-unplug capture runs; off-target
                // release must restore the original rather than leave a duplicate.
                const codeMove = altDown && Boolean(blockly.ExternalBlockTarget?.enabled?.());
                // 定义帽子上的参数椭圆（影子）拖动时积木库本来就复制一份（duplicateOnDrag_）。
                // 再按 Alt 复制，会先在原处多出一块孤零零的影子参数、积木库再复制它，定义里的
                // 那颗参数从此失效（#780）。这类积木 Alt 拖动就是普通拖动。
                const dupOnDrag = Boolean(this.shouldDuplicateOnDrag_ || block.isShadow?.());
                if (altDown && ctrlHeld && useAltCopy && useCtrlBox && !codeMove && !dupOnDrag &&
                    block.type !== 'procedures_definition') {
                    /*
                     * Ctrl+Alt：只复制当前这一块本身，不带下面的，也不带 C 形积木里面的
                     * （GANDI-911）。原来的积木不动。
                     */
                    this.startWorkspace_?.setResizesEnabled?.(false);
                    let fresh = null;
                    try {
                        fresh = copyShell(block, this.startWorkspace_);
                    } catch (err) {
                        console.error('[code-batch-select] 复制失败', err);
                    }
                    if (fresh) {
                        block = fresh;
                        this.targetBlock_ = fresh;
                        if (blockly.Events.isEnabled()) {
                            blockly.Events.fire(new blockly.Events.BlockCreate(fresh));
                        }
                    }
                } else if (altDown && useAltCopy && !codeMove && !dupOnDrag &&
                    block.type !== 'procedures_definition') {
                    /*
                     * Alt：复制一份，拖走副本。
                     *
                     * 复制范围：这块选中了就复制整批选中的积木（只含选中的那些，
                     * 见 copySelection），否则是它下面的一整串（blockToDom 默认就会带上 next）。
                     */
                    this.startWorkspace_?.setResizesEnabled?.(false);
                    let fresh = null;
                    if (block.boxed && picked.length) {
                        try {
                            const src = headOf(block);
                            const {roots, map} = copySelection(this.startWorkspace_);
                            fresh = map.get(src) ?? null;
                            if (fresh) {
                                const leadCopy = fresh;
                                const at = leadCopy.getRelativeToSurfaceXY();
                                following = roots.filter(h => h !== leadCopy).map(h => ({
                                    block: h,
                                    dx: h.getRelativeToSurfaceXY().x - at.x,
                                    dy: h.getRelativeToSurfaceXY().y - at.y
                                }));
                                leader = leadCopy;
                            }
                        } catch (err) {
                            console.error('[code-batch-select] 复制失败', err);
                        }
                    } else {
                        blockly.Events.disable();
                        try {
                            const xml = blockly.Xml.blockToDom(block, false, undefined, true);
                            fresh = blockly.Xml.domToBlock(xml, this.startWorkspace_);
                            // 影子块的 id 会跟原来的撞，换一批。
                            blockly.scratchBlocksUtils?.changeObscuredShadowIds?.(fresh);
                            const xy = block.getRelativeToSurfaceXY();
                            fresh.moveBy(xy.x, xy.y);
                        } catch (err) {
                            console.error('[code-batch-select] 复制失败', err);
                        }
                        blockly.Events.enable();
                        if (fresh && blockly.Events.isEnabled()) {
                            blockly.Events.fire(new blockly.Events.BlockCreate(fresh));
                        }
                    }
                    if (fresh) {
                        block = fresh;
                        this.targetBlock_ = fresh;
                        if (following.length && !followTimer) {
                            followTimer = requestAnimationFrame(moveOthers);
                        }
                    }
                } else if (!codeMove && block.boxed && picked.length > 0) {
                    // 先记下每段原来所属的代码框：下面摘出来之后就查不到父串的归属了。
                    const before = picked
                        .filter(b => !b.parentBlock_ || !picked.some(x => x.id === b.parentBlock_.id))
                        .map(b => ({block: b, frame: b.getTopFrame?.() ?? null}));
                    /*
                     * 拖的是选中的那一批：把各段从串里摘出来，上下接上。
                     *
                     * 抓的可能是一段中间或末尾的那块 —— Blockly 起拖会把抓的块从它上面
                     * 那块拔下来，一段就散了。所以让 Blockly 拖这一段的头，抓的块跟着
                     * 头走，鼠标下面还是原来那块。
                     */
                    const lead = detachPicked(block);
                    detachedSources = before;
                    if (lead !== block) {
                        this.targetBlock_ = lead;
                    }
                    if (following.length && !followTimer) {
                        followTimer = requestAnimationFrame(moveOthers);
                    }
                } else if (!codeMove && ctrlDown && useCtrlBox) {
                    /*
                     * 按住 Ctrl 拖一块没选过的：只把它自己拽出来，不带下面的。
                     *
                     * unplug(true) 会把它下面那一串接回它上面那块；它是串头的话
                     * 下面那串就留在原地。
                     *
                     * C 形积木肚子里的串：默认留下顶替它（只拖外壳）；设置成「连同里面的积木」时
                     * 把这块的整棵子树都当成拖的这一段，肚子里的就不会被摘出来，跟着壳走。
                     */
                    const inside = ctrlDragC === 'whole' ?
                        new Set<Any>(block.getDescendants(false)) : null;
                    detachedSources = [{block, frame: block.getTopFrame?.() ?? null}];
                    cutSegment([block], inside ? b => inside.has(b) : b => b === block);
                }
            }
            if (!detachedSources) {
                return origStart.call(this, ...args);
            }
            this.dragFrameSources_ = detachedSources;
            try {
                return origStart.call(this, ...args);
            } finally {
                this.dragFrameSources_ = null;
            }
        };

        /* --- 猴补丁：点击积木 ---------------------------------------------- */

        /*
         * 刚被当成 Ctrl 点选处理过的那一下，**不让 Blockly 发 click** —— 那个事件传
         * 到 VM 会把这一串脚本跑起来，按着 Ctrl 挑积木的人不想要这个。收尾两句照抄
         * 原函数，手势的事件组得关上。
         */
        const origClick = blockly.Gesture.prototype.doBlockClick_;
        blockly.Gesture.prototype.doBlockClick_ = function (this: Any, ...args: Any[]) {
            if (swallowClick && !this.flyout_) {
                swallowClick = false;
                this.bringBlockToFront_?.();
                blockly.Events.setGroup(false);
                return undefined;
            }
            return origClick.call(this, ...args);
        };

        /* --- 复制 / 粘贴 / 删除 -------------------------------------------- */

        const copyPicked = (): void => {
            prune();
            clipboard = [];
            const heads = picked.filter(b =>
                !b.parentBlock_ || !picked.some(x => x.id === b.parentBlock_.id));
            for (const head of heads) {
                const stop = endNextOf(head, picked);
                const xml = blockly.Xml?.blockToDom?.(head, false, stop?.id, true);
                if (!xml) {
                    continue;
                }
                const xy = head.getRelativeToSurfaceXY();
                clipboard.push({xml, x: xy.x, y: xy.y});
            }
        };

        const pasteInto = (ws: Any, at: {x: number; y: number} | null): void => {
            if (clipboard.length === 0 || !ws) {
                return;
            }
            const baseX = Math.min(...clipboard.map(c => c.x));
            const baseY = Math.min(...clipboard.map(c => c.y));
            const drop = at ?? {x: baseX + 24, y: baseY + 24};
            blockly.Events?.setGroup?.(true);
            const fresh: Any[] = [];
            for (const row of clipboard) {
                const block = blockly.Xml?.domToBlock?.(row.xml, ws);
                if (!block) {
                    continue;
                }
                blockly.scratchBlocksUtils?.changeObscuredShadowIds?.(block);
                const xy = block.getRelativeToSurfaceXY();
                // 保持它们之间的相对位置 —— 一批积木的排布本身就是信息。
                block.moveBy(
                    drop.x + (row.x - baseX) - xy.x,
                    drop.y + (row.y - baseY) - xy.y
                );
                fresh.push(block);
            }
            // 粘在代码框里的，归那个框。
            ws.updateFrameMembership?.(fresh);
            blockly.Events?.setGroup?.(false);
            // 粘出来的是一整棵：串里的后几块、输入和肚子里的也算选中，不只是各自的头。
            setPicked(fresh.flatMap(b => b.getDescendants(false)).filter(b => !b.isShadow_), ws);
        };

        deletePicked = (): void => {
            prune();
            if (picked.length === 0) {
                return;
            }
            const doomed = picked.slice();
            const doomedSet = new Set<Any>(doomed);
            const ws = pickedWs;
            clearPicked();
            blockly.Events?.setGroup?.(true);
            /*
             * 逐块删，不是只删每段的头：dispose(true) 会把下面接着的那一串留下来、补回上家，
             * 只删头的话整段选中的串里除了头全还在。父块先删时它肚子里和输入里的块已跟着
             * 没了（alive 判掉），串里的下一块则由上一块补位后轮到自己。
             */
            for (const block of doomed) {
                if (!alive(block)) {
                    continue;
                }
                // VM 那边靠这个知道块没了；不发的话积木删了但脚本还在跑。
                ws?.fireDeletionListeners?.(block);
                /*
                 * C 形积木只删它自己：肚子里没被选的串先挪到它的位置上，再删空壳。
                 * 肚子里没有这种串的，照旧 dispose(true) 补上家。
                 */
                const hollow = block.inputList?.some((input: Any) =>
                    liftableKid(input, (b: Any) => doomedSet.has(b)));
                if (hollow) {
                    cutSegment([block], b => doomedSet.has(b));
                    block.dispose?.(false, true);
                } else {
                    block.dispose?.(true, true);
                }
            }
            blockly.Events?.setGroup?.(false);
        };

        let lastMouse: {x: number; y: number} | null = null;
        const trackMouse = (e: MouseEvent): void => {
            lastMouse = {x: e.clientX, y: e.clientY};
        };

        const onKey = (e: KeyboardEvent): void => {
            const el = e.target as HTMLElement | null;
            if (el?.tagName === 'INPUT' || el?.tagName === 'TEXTAREA' ||
                el?.isContentEditable) {
                return;
            }
            /*
             * 键盘归不归积木区，和积木库自己用同一个判据（blocks/blockKeys.ts：最后一次按下 /
             * 聚焦在不在工作区里）。不问的话，在造型、声音窗口里按 Ctrl+V，这一批照样粘进
             * 背后的工作区（#398），Delete 也会删掉这里选中的积木。
             */
            if (blockly.Keys?.canHandleEvent && !blockly.Keys.canHandleEvent(e)) {
                return;
            }
            if (e.key === 'Escape' && picked.length) {
                clearPicked();
                e.preventDefault();
                return;
            }
            if ((e.key === 'Delete' || e.key === 'Backspace') && picked.length) {
                deletePicked();
                e.preventDefault();
                return;
            }
            if (!ctrlOf(e)) {
                return;
            }
            const key = e.key.toLowerCase();
            if ((key === 'z' || key === 'y') && picked.length) {
                /*
                 * 撤销 / 重做：积木库看到有批量选择就什么都不做。粘贴 DSL 之类的操作会选中
                 * 一批新积木，紧接着按 Ctrl+Z 却没反应，所以这里先放掉选择，再让积木库撤销。
                 */
                clearPicked();
                return;
            }
            if (key === 'c' && picked.length) {
                copyPicked();
                e.preventDefault();
            } else if (key === 'x' && picked.length) {
                copyPicked();
                deletePicked();
                e.preventDefault();
            } else if ((key === 'c' || key === 'x') && !picked.length && blockly.selected) {
                /*
                 * 单块复制，走积木库自己的剪贴板。这一批的剪贴板得让位：不然下面这条
                 * Ctrl+V 先粘的是之前复制的那一批，后复制的这一块反而粘不出来。
                 */
                clipboard = [];
            } else if (key === 'v' && clipboard.length) {
                const ws = (lastMouse && workspaceAt(
                    document.elementFromPoint(lastMouse.x, lastMouse.y))) ||
                    pickedWs || ctx.workspace;
                if (!ws) {
                    return;
                }
                /*
                 * 粘到鼠标底下。
                 *
                 * getMouseVectorPosition 把屏幕坐标换成工作区坐标 —— 工作区能平移
                 * 缩放，直接拿 clientX 当块坐标会差出十万八千里。
                 */
                const at = lastMouse && blockly.Utils?.getMouseVectorPosition
                    ? blockly.Utils.getMouseVectorPosition(
                        {clientX: lastMouse.x, clientY: lastMouse.y}, ws)
                    : null;
                pasteInto(ws, at);
                e.preventDefault();
            }
        };

        /* --- 右键菜单 ------------------------------------------------------ */

        let menuId: Any = null;
        if (blockly.ContextMenu?.addDynamicMenuItem) {
            menuId = blockly.ContextMenu.addDynamicMenuItem(
                (items: Any[], _t: Any, event: MouseEvent) => {
                    prune();
                    if (picked.length > 1) {
                        return items.splice(0, items.length, {
                            id: 'batch-copy',
                            text: t('复制选中的 {length} 块', {length: picked.length}),
                            enabled: true,
                            callback: copyPicked
                        }, {
                            id: 'batch-delete',
                            text: t('删除选中的 {length} 块', {length: picked.length}),
                            enabled: true,
                            callback: deletePicked
                        });
                    }
                    if (clipboard.length > 0) {
                        items.push({
                            id: 'batch-paste',
                            text: t('粘贴选中的积木'),
                            enabled: true,
                            callback: () => {
                                const ws = workspaceAt(event?.target) ?? ctx.workspace;
                                const at = blockly.Utils?.getMouseVectorPosition
                                    ? blockly.Utils.getMouseVectorPosition(event, ws)
                                    : null;
                                pasteInto(ws, at);
                            }
                        });
                    }
                    return items;
                },
                {targetNames: ['blocks', 'workspace']}
            );
        }

        const onKeyState = (e: KeyboardEvent): void => {
            altDown = e.altKey;
        };

        document.addEventListener('mousedown', onDown, true);
        document.addEventListener('mousemove', onMove, true);
        document.addEventListener('mouseup', onUp, true);
        document.addEventListener('mouseup', stopFollowing);
        document.addEventListener('wheel', onWheel, {capture: true, passive: true});
        window.addEventListener('blur', abortBox);
        document.addEventListener('mousemove', trackMouse);
        document.addEventListener('keydown', onKey, true);
        document.addEventListener('keydown', onKeyState, true);
        document.addEventListener('keyup', onKeyState, true);

        const reg = ctx.registerSettings(t('选择特定积木'), [
            {
                key: 'ctrlBox',
                label: t('Ctrl 框选与拖动'),
                type: 'switch',
                value: useCtrlBox,
                hint: t('在空白处按住 Ctrl 框选一批积木（可为一串积木中间的几块），拖出后上下') +
                    t('两段自动衔接；按住 Ctrl 拖动积木，仅拖出该积木；按住 Ctrl 点击积木，可加入或移出选择'),
                onChange: v => {
                    useCtrlBox = Boolean(v);
                }
            },
            {
                key: 'ctrlDragC',
                label: t('按住 Ctrl 拖 C 形积木时'),
                type: 'select',
                value: ctrlDragC,
                options: [
                    {label: t('只拖外壳'), value: 'shell'},
                    {label: t('连同里面的积木一起拖出'), value: 'whole'}
                ],
                hint: t('只拖外壳时，里面的积木留在原处顶替它的位置'),
                onChange: v => {
                    ctrlDragC = v === 'whole' ? 'whole' : 'shell';
                }
            },
            {
                key: 'altCopy',
                label: t('Alt 拖动快捷复制'),
                type: 'switch',
                value: useAltCopy,
                hint: t('按住 Alt 拖动积木，将拖出其副本'),
                onChange: v => {
                    useAltCopy = Boolean(v);
                }
            }
        ]);

        return () => {
            reg.dispose();
            clearPicked();
            stopFollowing();
            pending = null;
            ctrlClick = null;
            swallowClick = false;
            abortBox();
            style.remove();
            delete blockly.pickBlocks;
            blockly.Gesture.prototype.startDraggingBlock_ = origStart;
            blockly.Gesture.prototype.doBlockClick_ = origClick;
            if (menuId !== null) {
                blockly.ContextMenu?.deleteDynamicMenuItem?.(menuId);
            }
            document.removeEventListener('mousedown', onDown, true);
            document.removeEventListener('mousemove', onMove, true);
            document.removeEventListener('mouseup', onUp, true);
            document.removeEventListener('mouseup', stopFollowing);
            document.removeEventListener('wheel', onWheel, true);
            window.removeEventListener('blur', abortBox);
            document.removeEventListener('mousemove', trackMouse);
            document.removeEventListener('keydown', onKey, true);
            document.removeEventListener('keydown', onKeyState, true);
            document.removeEventListener('keyup', onKeyState, true);
        };
    }
});
