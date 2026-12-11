import {engine} from '@/vm/engine';
import {getSettings} from '@/settings';
import {useEditorDragStyle} from './fullscreen';

/**
 * Everything the stage does with the pointer and the keyboard.
 *
 * This is Gandi 2.0's stage container (src/containers/stage.jsx) with React and
 * redux taken out and nothing else changed: the same events on the same
 * elements, the same 400ms hold and 3px threshold before a drag starts, the
 * same "editor drag style" where the sprite is lifted onto a canvas of its own
 * while it is carried, the same coordinate conversion.
 *
 * It was written here from scratch before, and it showed: the mouse was never
 * posted to the VM at all, so `mouse x`, `mouse y` and "glide to mouse-pointer"
 * all read zero and every sprite that followed the pointer sat in the middle of
 * the stage instead.  Sprites could not be dragged on the stage either.  None
 * of that is worth reinventing.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

/** Same as the block drag threshold. */
const DRAG_THRESHOLD = 3;

/** How long the pointer must be held still before a drag begins. */
const DRAG_HOLD = 400;

/**
 * 这一下按编辑器的拖法来吗。
 *
 * 编辑器的拖法：舞台上哪个角色都拿得起来，拿在一张单独的画布上走，松手才落下。全屏是
 * 在玩作品，按播放器的：只有作品设成可拖动的角色能拖，角色本身跟着走（见 stage/fullscreen）。
 * 设置里关掉「编辑器里拖动任意角色」，编辑器里也彻底按播放器的来。以前按住 Shift 还能拖任意
 * 角色，可 Shift 是很多游戏的奔跑键，玩着玩着就把角色拎走了；要摆位就把设置打开。
 * @returns 按编辑器的拖法
 */
const editorDragStyle = (): boolean =>
    useEditorDragStyle() && getSettings().stageDragInEditor;

/**
 * 作品在跑：有不是监视器刷新的线程。
 * @returns 在跑
 */
const projectRunning = (): boolean =>
    (engine.vm.runtime.threads as Any[]).some(thread => !thread.updateMonitor);

/**
 * 切场景前把每个工作区里正在进行的手势掐掉。
 *
 * 旧场景角色的工作区马上要被停放（面板卸载 → parkWorkspace），一个拖到一半的
 * 积木会跟着一个已经不在文档里的工作区走，松手时落到不知哪儿去。脚本也能切
 * 场景，所以这不只是「点卡片前先松手」能避免的事。每个工作区单独 try：正在被
 * 拆的工作区上 cancel 可能自己就抛。
 */
const cancelBlocklyGestures = (): void => {
    const blockly = (window as unknown as {Blockly?: Any}).Blockly;
    const workspaces = Object.values(blockly?.Workspace?.WorkspaceDB_ ?? {}) as Any[];
    for (const ws of workspaces) {
        try {
            ws?.currentGesture_?.cancel?.();
        } catch {
            // 工作区正在被拆，没什么可取消的了。
        }
    }
};

/*
 * 只装一次，不跟着舞台面板的挂载走：舞台没开着的时候作品照样在跑、积木照样能
 * 拖，脚本一切场景这条守卫也得在。
 */
let sceneGuardInstalled = false;
const installSceneSwitchGuard = (): void => {
    if (sceneGuardInstalled) {
        return;
    }
    sceneGuardInstalled = true;
    engine.vm.on('SCENE_WILL_SWITCH', cancelBlocklyGestures);
};

const getEventXY = (e: MouseEvent | TouchEvent): {x: number; y: number} => {
    const touch = e as TouchEvent;
    if (touch.touches && touch.touches[0]) {
        return {x: touch.touches[0].clientX, y: touch.touches[0].clientY};
    }
    if (touch.changedTouches && touch.changedTouches[0]) {
        return {x: touch.changedTouches[0].clientX, y: touch.changedTouches[0].clientY};
    }
    const mouse = e as MouseEvent;
    return {x: mouse.clientX, y: mouse.clientY};
};

/** 这一串触摸事件里编号为 id 的那根手指；不是触摸事件、或这根手指没动，返回 null。 */
const touchOf = (e: MouseEvent | TouchEvent, id: number | null): Touch | null => {
    const list = (e as TouchEvent).changedTouches;
    if (!list || id === null) {
        return null;
    }
    for (let i = 0; i < list.length; i++) {
        if (list[i].identifier === id) {
            return list[i];
        }
    }
    return null;
};

/**
 * 画布从自己的版面到屏幕的线性变换：各级祖先的 CSS transform 叠起来，只留旋转和缩放（平移由
 * 包围盒的中心给）。没有转、没有缩时返回 null。
 *
 * 手机竖着拿的时候宿主会把整个播放器转 90° 当横屏用（社区的手机播放页就是这样）。这时
 * getBoundingClientRect 量到的是转过之后的外接矩形，拿「减去左上角」换算，点哪儿都是错的。
 * @param el 画布
 * @returns 变换的线性部分，或 null
 */
const screenTransformOf = (el: HTMLElement): DOMMatrix | null => {
    const win = el.ownerDocument.defaultView ?? window;
    const Matrix = (win as Any).DOMMatrix as typeof DOMMatrix | undefined;
    if (!Matrix) {
        return null;
    }
    let total: DOMMatrix | null = null;
    for (let node: Element | null = el; node; node = node.parentElement) {
        const transform = win.getComputedStyle(node).transform;
        if (transform && transform !== 'none') {
            const own = new Matrix(transform);
            total = total ? own.multiply(total) : own;
        }
    }
    if (!total) {
        return null;
    }
    const {a, b, c, d} = total;
    const flat = Math.abs(a - 1) < 1e-6 && Math.abs(d - 1) < 1e-6 && Math.abs(b) < 1e-6 && Math.abs(c) < 1e-6;
    return flat ? null : new Matrix([a, b, c, d, 0, 0]);
};

/**
 * 按的是哪个键：0 左、1 中、2 右，触屏算左键。VM 按键记账（「按下鼠标 [右键]?」），
 * 按下和松开都得带上，不然松开时它不知道该放掉哪一个，右键就一直算按着。
 */
const buttonOf = (e: MouseEvent | TouchEvent): number => {
    const button = (e as MouseEvent).button;
    return typeof button === 'number' ? button : 0;
};

/**
 * 舞台拖动先问一圈这个：扩展（物理）可以把「从这里拖」接过去，按自己的方式拖，比如
 * 把刚体挂在拖拽关节上甩出去。接手就返回一个会话，之后鼠标的舞台坐标交给 move，松手
 * 或拖动被打断时调 end；返回空就照常按角色拖。
 */
interface StageDragSession {
    move: (x: number, y: number) => void;
    end: () => void;
}
type StageDragHandler = (input: {x: number; y: number; editor: boolean}) => StageDragSession | null;

interface Rect {
    top: number;
    left: number;
    width: number;
    height: number;
}

/**
 * Attach the stage's input to a canvas.  Returns a function that detaches it.
 *
 * The drag canvas is the editor's, not the renderer's: while a sprite is being
 * carried it is drawn as a plain image over the stage, and the sprite itself is
 * hidden, which is what makes dragging smooth however busy the project is.
 */
export const attachStageInput = (
    canvas: HTMLCanvasElement,
    dragCanvas: HTMLCanvasElement
): (() => void) => {
    const vm = engine.vm;
    /*
     * 画布此刻所在的文档和窗口。
     *
     * 进画中画时画布被搬进另一个文档（引擎的 mountStage 搬完会重新接一遍这里），
     * 那边的 mousemove / mouseup 只发给那个文档 —— 挂在主文档上，松手永远回不来，
     * 一拖就卡在拖动状态里。所以跟着画布走，不写死 document / window。
     */
    const doc = canvas.ownerDocument;
    const win = doc.defaultView ?? window;
    let rect: Rect = {top: 0, left: 0, width: 1, height: 1};
    /** 画布被转过、缩过时，屏幕坐标换回画布版面的逆变换和包围盒中心；见 screenTransformOf。 */
    let inverse: DOMMatrix | null = null;
    let centre: [number, number] = [0, 0];
    /*
     * 按在舞台上的那根手指。手机上一只手按虚拟按键、另一只手点舞台是常事：document 上的
     * touchmove / touchend 别的手指也会来，不认编号的话，松开方向键就成了舞台上松开鼠标，
     * 推摇杆就成了鼠标在动。舞台只跟最先按上来的那根手指走（作品只有一个鼠标）。
     */
    let touchId: number | null = null;

    let mouseDown = false;
    let mouseDownPosition: [number, number] | null = null;
    let mouseDownTimeout: number | null = null;
    let dragging = false;
    let dragId: string | null = null;
    let dragOffset: [number, number] = [0, 0];
    let external: StageDragSession | null = null;
    /** 这一次拖动的拖法，开始时定下，拖到一半不换（全屏、设置都可能中途变）。 */
    let editorStyle = true;

    const renderer = (): Any => vm.renderer;

    /*
     * 这一帧量过没有。指针移动时一帧只量一次：量一次是 getBoundingClientRect 加上沿祖先链逐个
     * getComputedStyle（screenTransformOf），样式脏着的时候每一下都逼浏览器当场重算样式。
     * 触屏、高回报率鼠标、画中画里一帧能来好几个 move，原来每个都量。下一帧开头作废，
     * 所以画布挪了位置、大小没变（见 onMouseMove 的说明）最多晚一帧就跟上。
     * 按下、松开、双击照旧每次都量：那几下决定点到谁，次数也少。
     */
    let rectFresh = false;
    let rectFrame = 0;
    const staleNextFrame = (): void => {
        if (rectFrame !== 0) {
            return;
        }
        rectFrame = win.requestAnimationFrame(() => {
            rectFrame = 0;
            rectFresh = false;
        });
    };

    const updateRect = (): void => {
        rectFresh = true;
        staleNextFrame();
        const box = canvas.getBoundingClientRect();
        const linear = screenTransformOf(canvas);
        if (!linear) {
            inverse = null;
            rect = {top: box.top, left: box.left, width: box.width, height: box.height};
            return;
        }
        // 转过之后外接矩形的宽高不是画布的宽高；作品坐标按画布自己的版面算（渲染器也是）。
        inverse = linear.inverse();
        centre = [box.left + (box.width / 2), box.top + (box.height / 2)];
        rect = {top: box.top, left: box.left, width: canvas.clientWidth || 1, height: canvas.clientHeight || 1};
    };
    updateRect();

    /** 屏幕上的一点换成画布上的一点（画布版面的像素，左上角是 0）。 */
    const toCanvas = (clientX: number, clientY: number): [number, number] => {
        if (!inverse) {
            return [clientX - rect.left, clientY - rect.top];
        }
        const dx = clientX - centre[0];
        const dy = clientY - centre[1];
        return [
            (inverse.a * dx) + (inverse.c * dy) + (rect.width / 2),
            (inverse.b * dx) + (inverse.d * dy) + (rect.height / 2)
        ];
    };

    /**
     * 这个事件落在画布上的哪一点；触摸事件只认按在舞台上的那根手指，别的手指返回 null。
     * @param e 事件
     * @returns 画布上的点，或 null
     */
    const pointOf = (e: MouseEvent | TouchEvent): [number, number] | null => {
        if ('touches' in e) {
            const finger = touchOf(e, touchId);
            return finger ? toCanvas(finger.clientX, finger.clientY) : null;
        }
        const {x, y} = getEventXY(e);
        return toCanvas(x, y);
    };

    /** Canvas pixels to the stage's own coordinates, centre at zero. */
    const toScratch = (x: number, y: number): [number, number] => {
        const native = renderer()?.getNativeSize?.() ?? [engine.stageWidth, engine.stageHeight];
        return [
            (native[0] / rect.width) * (x - (rect.width / 2)),
            (native[1] / rect.height) * (y - (rect.height / 2))
        ];
    };

    const positionDragCanvas = (x: number, y: number): void => {
        dragCanvas.style.transform = `translate(${x}px, ${y}px)`;
    };

    const drawDragCanvas = (drawable: Any, x: number, y: number): void => {
        const {imageData, x: boundsX, y: boundsY, width, height} = drawable;
        dragCanvas.width = imageData.width;
        dragCanvas.height = imageData.height;
        // On a high-DPI screen the size in layout pixels is not the size of the
        // data that was extracted.
        dragCanvas.style.width = `${width}px`;
        dragCanvas.style.height = `${height}px`;
        dragCanvas.getContext('2d')?.putImageData(imageData, 0, 0);
        // Placed so the point that was picked sits at (0, 0), which is what
        // lets positionDragCanvas move it with nothing but a translation.
        dragCanvas.style.left = `${boundsX - x}px`;
        dragCanvas.style.top = `${boundsY - y}px`;
        dragCanvas.style.display = 'block';
    };

    const clearDragCanvas = (): void => {
        dragCanvas.width = 0;
        dragCanvas.height = 0;
        dragCanvas.style.display = 'none';
    };

    const cancelHold = (): void => {
        if (mouseDownTimeout !== null) {
            win.clearTimeout(mouseDownTimeout);
        }
        mouseDownTimeout = null;
    };

    /** 这一点换成作品坐标（y 朝上）。 */
    const toProject = (x: number, y: number): [number, number] => {
        const [sx, sy] = toScratch(x, y);
        return [sx, -sy];
    };

    const claimDrag = (x: number, y: number): StageDragSession | null => {
        const handlers = (vm.runtime as Any).stageDragHandlers as Set<StageDragHandler> | undefined;
        if (!handlers?.size) {
            return null;
        }
        const [px, py] = toProject(x, y);
        for (const handler of handlers) {
            try {
                const session = handler({x: px, y: py, editor: editorStyle});
                if (session) {
                    return session;
                }
            } catch {
                // 扩展出错就当它没接手，照常拖角色。
            }
        }
        return null;
    };

    const endExternal = (): void => {
        const session = external;
        external = null;
        try {
            session?.end();
        } catch {
            // 会话已经失效了。
        }
    };

    const startDrag = (x: number, y: number): void => {
        if (dragId || external) {
            return;
        }
        editorStyle = editorDragStyle();
        external = claimDrag(x, y);
        if (external) {
            dragging = true;
            return;
        }
        const drawableId = renderer()?.pick(x, y);
        if (drawableId === null || drawableId === undefined) {
            return;
        }
        const targetId = vm.getTargetIdForDrawableId(drawableId);
        if (targetId === null) {
            return;
        }
        const target = vm.runtime.getTargetById(targetId);
        if (!target) {
            return;
        }
        // Played the player's way, only the sprites the project made draggable
        // can be picked up; see editorDragStyle.
        if (!editorStyle && !target.draggable) {
            return;
        }
        // Dragging always brings the target to the front.
        target.goToFront();

        const [mouseX, mouseY] = toScratch(x, y);
        dragOffset = [target.x - mouseX, -(target.y + mouseY)];
        vm.startDrag(targetId);
        dragging = true;
        dragId = targetId;

        // Lifting the sprite onto a canvas of its own is the editor's way of
        // dragging.  A project being played moves the sprite itself, because
        // that is what the project can see: `x position` has to change while
        // the sprite is being carried.
        if (!editorStyle) {
            return;
        }
        const drawable = renderer()?.extractDrawableScreenSpace?.(drawableId);
        if (drawable) {
            drawDragCanvas(drawable, x, y);
            positionDragCanvas(x, y);
            vm.postSpriteInfo({visible: false}, targetId);
            renderer()?.draw();
        }
    };

    /** Where a sprite held at this point belongs, in project coordinates. */
    const draggedTo = (x: number, y: number): {x: number; y: number} => {
        const [spriteX, spriteY] = toScratch(x, y);
        return {x: spriteX + dragOffset[0], y: -(spriteY + dragOffset[1])};
    };

    const stopDrag = (x: number, y: number): void => {
        if (external) {
            endExternal();
            dragging = false;
            return;
        }
        const id = dragId;
        const info: Record<string, unknown> = editorStyle
            ? {visible: true}
            : {};
        // Only moved if it was let go of over the stage; dropped outside, the
        // sprite stays where it was.
        if (x > 0 && x < rect.width && y > 0 && y < rect.height) {
            Object.assign(info, draggedTo(x, y), {force: true});
        }
        vm.postSpriteInfo(info, id);
        vm.stopDrag(id);
        dragging = false;
        dragId = null;
        clearDragCanvas();
    };

    /*
     * 场景要切了，手里的角色放回原处。
     *
     * 被拖的角色马上要休眠：drawable 销毁、离开 runtime.targets。拖动画布上那张
     * 图会一直糊在舞台上，角色本身还是 visible: false（编辑器拖法把真身藏起来
     * 了），切回来就是一个消失的角色。VM 那边也会 stopDrag，但拖动画布和藏起来
     * 的 visible 是编辑器的事。按下状态一起清掉：切换之后指针多半还按着，不然
     * 下一次 mousemove 就会把新场景里的谁捡起来。
     */
    const cancelDrag = (): void => {
        cancelHold();
        mouseDown = false;
        mouseDownPosition = null;
        endExternal();
        if (dragging && dragId) {
            if (editorStyle) {
                vm.postSpriteInfo({visible: true}, dragId);
            }
            vm.stopDrag(dragId);
        }
        dragging = false;
        dragId = null;
        clearDragCanvas();
    };

    const onMouseMove = (e: MouseEvent | TouchEvent): void => {
        /*
         * 每次都重新量画布在哪。
         *
         * 画布挪了位置、大小却没变的时候，尺寸观察器和窗口的 resize / scroll 都不会
         * 响：拖动舞台浮窗、旁边的面板收起让舞台挪了一截、浮窗刚出场的那段动画。
         * 按旧位置换算，「移到鼠标指针」的角色就偏出去一大截，甚至贴在舞台边上。
         * 一帧量一次（rectFresh），同一帧里后来的 move 用刚量的。
         *
         * 不再把 move 攒到下一帧才交给 VM：浏览器本来就把 mousemove / touchmove 对齐到帧，
         * 攒一下只会让「移到鼠标指针」多晚一帧。
         */
        if (!rectFresh) {
            updateRect();
        }
        const point = pointOf(e);
        if (!point) {
            return;
        }
        const at: [number, number] = point;

        if (mouseDown && !dragging && mouseDownPosition) {
            const distance = Math.sqrt(
                Math.pow(at[0] - mouseDownPosition[0], 2) +
                Math.pow(at[1] - mouseDownPosition[1], 2)
            );
            if (distance > DRAG_THRESHOLD) {
                cancelHold();
                startDrag(mouseDownPosition[0], mouseDownPosition[1]);
            }
        }
        if (mouseDown && dragging && external) {
            external.move(...toProject(at[0], at[1]));
        } else if (mouseDown && dragging) {
            if (editorStyle) {
                // The lifted copy moves; the sprite catches up when it lands.
                positionDragCanvas(at[0], at[1]);
            } else {
                // Nothing was lifted, so the sprite itself follows -- which is
                // also what lets the project read where it is being taken.
                vm.postSpriteInfo(
                    {...draggedTo(at[0], at[1]), force: true}, dragId
                );
            }
        }
        vm.postIOData('mouse', {
            x: at[0],
            y: at[1],
            canvasWidth: rect.width,
            canvasHeight: rect.height
        });
    };

    /*
     * 作品里用了「按下鼠标 [右键]?」，舞台上的右键就归作品：不弹浏览器的右键菜单，
     * 不然右键一按就被菜单吃掉，松手的事件也回不来。用没用到由 VM 记着（积木第一次
     * 求值时置上 usesRightClickDown），没用到的作品右键照旧。
     */
    const onContextMenu = (e: MouseEvent): void => {
        if (vm.runtime.ioDevices?.mouse?.usesRightClickDown) {
            e.preventDefault();
        }
    };

    const onMouseUp = (e: MouseEvent | TouchEvent): void => {
        updateRect();
        const point = pointOf(e);
        if (!point) {
            return;
        }
        if ('touches' in e) {
            touchId = null;
        }
        const at: [number, number] = point;
        cancelHold();
        mouseDown = false;
        mouseDownPosition = null;
        const wasDragging = dragging;
        if (dragging) {
            stopDrag(at[0], at[1]);
        }
        vm.postIOData('mouse', {
            isDown: false,
            button: buttonOf(e),
            x: at[0],
            y: at[1],
            canvasWidth: rect.width,
            canvasHeight: rect.height,
            wasDragged: wasDragging
        });
    };

    const onMouseDown = (e: MouseEvent | TouchEvent): void => {
        updateRect();
        const mouse = e as MouseEvent;
        /*
         * 触屏按「有没有 touches」认，不用 instanceof TouchEvent：画中画里的事件是
         * 那扇窗自己的 TouchEvent 类，拿主窗口的类去比永远是假。
         */
        const touch = 'touches' in e;
        if (touch) {
            const fingers = (e as TouchEvent).changedTouches;
            // 已经有一根手指按着舞台：后来的手指不算（作品只有一个鼠标），也别让它拖动页面。
            if (touchId !== null && (e as TouchEvent).touches.length > 1) {
                e.preventDefault();
                return;
            }
            touchId = fingers && fingers[0] ? fingers[0].identifier : null;
        }
        const point = pointOf(e);
        if (!point) {
            return;
        }
        const at: [number, number] = point;
        if (mouse.button === 0 || touch) {
            mouseDownTimeout = win.setTimeout(() => startDrag(at[0], at[1]), DRAG_HOLD);
            mouseDownPosition = at;
            mouseDown = true;
        }
        vm.postIOData('mouse', {
            isDown: true,
            button: buttonOf(e),
            x: at[0],
            y: at[1],
            canvasWidth: rect.width,
            canvasHeight: rect.height
        });
        if (e.preventDefault) {
            // So a touch does not drag the page.
            e.preventDefault();
            // But anything being typed into should still lose focus.
            const active = doc.activeElement as HTMLElement | null;
            active?.blur?.();
        }
    };

    const onWheel = (e: WheelEvent): void => {
        vm.postIOData('mouseWheel', {deltaX: e.deltaX, deltaY: e.deltaY});
    };

    /**
     * Double-clicking a sprite on the stage selects it, as 2.0 does.
     *
     * 只在编辑的时候：全屏是在玩，作品在跑的时候点击是作品的输入 —— 射击游戏连点很容易
     * 凑成双击，每次都把编辑器切到被点中的角色（整块代码区重载），画面一卡一卡的，还会
     * 选中粒子之类的克隆体。点到克隆体选它的本体。
     */
    const onDoubleClick = (e: MouseEvent): void => {
        if (!useEditorDragStyle() || projectRunning()) {
            return;
        }
        updateRect();
        const [x, y] = toCanvas(e.clientX, e.clientY);
        const drawableId = renderer()?.pick(x, y);
        if (drawableId === null || drawableId === undefined) {
            return;
        }
        const targetId = vm.getTargetIdForDrawableId(drawableId);
        const target = targetId ? vm.runtime.getTargetById(targetId) : null;
        const original = target && !target.isOriginal && target.sprite ?
            vm.runtime.getSpriteTargetByName(target.sprite.name) : target;
        if (original) {
            vm.setEditingTarget(original.id);
        }
    };

    doc.addEventListener('mousemove', onMouseMove);
    doc.addEventListener('mouseup', onMouseUp);
    doc.addEventListener('touchmove', onMouseMove);
    doc.addEventListener('touchend', onMouseUp);
    // 来电、系统手势、页面被转走都会把手指收回去：当松开算，不然舞台上一直按着。
    doc.addEventListener('touchcancel', onMouseUp);
    canvas.addEventListener('mousedown', onMouseDown);
    canvas.addEventListener('touchstart', onMouseDown, {passive: false});
    canvas.addEventListener('wheel', onWheel, {passive: true});
    canvas.addEventListener('dblclick', onDoubleClick);
    canvas.addEventListener('contextmenu', onContextMenu);
    win.addEventListener('resize', updateRect);
    win.addEventListener('scroll', updateRect, true);
    /*
     * The canvas can change size without the window doing anything: switching
     * the stage between 4:3 and 16:9, or dragging a dock divider, resizes it
     * where it stands.  A rect measured before that turns every pointer
     * position into the wrong stage coordinate -- the readout on the bar and
     * the project's own mouse x and y both -- until the stage is next clicked.
     */
    // 用画布所在那扇窗的观察器：画中画里的元素，主窗口的观察器不一定报。
    const Observer = ((win as Any).ResizeObserver ?? ResizeObserver) as typeof ResizeObserver;
    const watcher = new Observer(updateRect);
    watcher.observe(canvas);
    vm.on('SCENE_WILL_SWITCH', cancelDrag);
    installSceneSwitchGuard();

    return () => {
        watcher.disconnect();
        if (rectFrame !== 0) {
            win.cancelAnimationFrame(rectFrame);
            rectFrame = 0;
        }
        vm.off('SCENE_WILL_SWITCH', cancelDrag);
        // 拿着角色时画布被搬走（进画中画、换布局）：松手的事件再也回不到这里，
        // 先把角色放回原处，不然它一直是藏着的。
        cancelDrag();
        doc.removeEventListener('mousemove', onMouseMove);
        doc.removeEventListener('mouseup', onMouseUp);
        doc.removeEventListener('touchmove', onMouseMove);
        doc.removeEventListener('touchend', onMouseUp);
        doc.removeEventListener('touchcancel', onMouseUp);
        canvas.removeEventListener('mousedown', onMouseDown);
        canvas.removeEventListener('touchstart', onMouseDown);
        canvas.removeEventListener('wheel', onWheel);
        canvas.removeEventListener('dblclick', onDoubleClick);
        canvas.removeEventListener('contextmenu', onContextMenu);
        win.removeEventListener('resize', updateRect);
        win.removeEventListener('scroll', updateRect, true);
    };
};

/** 作品在跑吗（和绿旗按钮同一个判据：非监视器线程数）。 */
const running = (): boolean => (engine.vm.runtime as Any)._nonMonitorThreadCount > 0;

/**
 * 这个键是不是打进某个控件里的：输入框、代码编辑器、终端（都是 textarea）、可编辑的文字，
 * 还有按钮（键盘按按钮时空格、回车是给它的）。
 * @param target 按键事件的目标
 * @returns 是给控件的
 */
const typingIn = (target: EventTarget | null): boolean => {
    const el = target as HTMLElement | null;
    if (!el || !el.tagName) {
        return false;
    }
    const tag = el.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON' ||
        el.isContentEditable || el.getAttribute('role') === 'textbox';
};

/**
 * The keyboard, posted to the VM.
 *
 * Taken from 2.0's vm-listener-hoc: keys meant for an input the user is typing
 * in are left alone, and space and the arrows are kept from scrolling the page.
 * Installed once for the editor rather than per stage.
 *
 * 可以接到别的文档上：舞台进了画中画之后，按键进的是那个窗口的文档，主文档这边
 * 一个事件都收不到。见 stage/pictureInPicture.ts。
 * @param doc 接到哪个文档，默认是主文档
 */
export const attachKeyboardInput = (doc: Document = document): (() => void) => {
    const vm = engine.vm;
    // 引擎一启动就装上（Engine.start 调这里），不必等舞台面板出现。
    installSceneSwitchGuard();
    const post = (e: KeyboardEvent, isDown: boolean): void => vm.postIOData('keyboard', {
        key: (!e.key || e.key === 'Dead') ? e.keyCode : e.key,
        keyCode: e.keyCode,
        // 输入系统（runtime.input）按物理位置认键，不受输入法、大小写、Shift 影响
        code: e.code,
        isDown
    });
    const loose = (e: KeyboardEvent): boolean => e.target === doc || e.target === doc.body;
    const onKeyDown = (e: KeyboardEvent): void => {
        if (!loose(e)) {
            return;
        }
        post(e, true);
        if (e.keyCode === 32 || (e.keyCode >= 37 && e.keyCode <= 40)) {
            e.preventDefault();
        }
    };
    /*
     * 造型、声音、资源、装配、角色栏这些面板点一下就把焦点留在自己的容器上（接它们自己的
     * 快捷键），只认 body 的话作品就一个键都收不到，非得回去点一下舞台。作品在跑的时候照样
     * 交给作品；正在打字的地方、按钮不给。停着的时候不给：在面板里按 Delete、空格不该顺手
     * 触发作品里「当按下某键」的脚本。
     * 挂在捕获阶段：面板自己处理方向键时会停掉冒泡，等到冒泡阶段就收不到了。方向键、空格
     * 不 preventDefault，面板照样拿去用（列表上下选、画板微调）。
     */
    const onPanelKeyDown = (e: KeyboardEvent): void => {
        if (!loose(e) && running() && !typingIn(e.target)) {
            post(e, true);
        }
    };
    const onKeyUp = (e: KeyboardEvent): void => {
        // Always taken, even those that have moved on to something else.
        // 挂在捕获阶段：面板停掉冒泡的话，松开的键在作品里会一直算按着
        post(e, false);
        // Never consume a focused control's keyup: native buttons activate on
        // Space release. Releasing a sensed key must not cancel that action.
    };
    /*
     * 鼠标点完按钮，焦点还留在按钮上：之后按的键目标是那颗按钮，上面 onKeyDown 的
     * 「目标必须是文档 / body」把它们全挡掉，作品读不到键，按键还会让按钮冒出焦点环
     * （按键会把已聚焦的按钮切成 :focus-visible）。点完就放手焦点，和 Scratch 里点完
     * 按钮键盘仍然进作品一致。键盘触发的点击（detail 为 0）不动，Tab 导航照旧；
     * 输入框、滑块这类要继续吃键的不碰。
     */
    const onClick = (e: MouseEvent): void => {
        if (!e.detail) {
            return;
        }
        const active = doc.activeElement as HTMLElement | null;
        if (active && active.tagName === 'BUTTON' && active.contains(e.target as Node)) {
            active.blur();
        }
    };
    // Alt+Tab and browser function keys can transfer focus without a keyup.
    const win = doc.defaultView;
    const releaseKeys = (): void => {
        vm.runtime.ioDevices.keyboard.resetKeyPressedCache();
        // 输入系统的动作各发一次「松开」，切出窗口再回来角色不会一直往前走
        vm.runtime.input?.releaseAll();
    };
    doc.addEventListener('keydown', onKeyDown);
    doc.addEventListener('keydown', onPanelKeyDown, true);
    doc.addEventListener('keyup', onKeyUp, true);
    doc.addEventListener('click', onClick);
    win?.addEventListener('blur', releaseKeys);
    return () => {
        doc.removeEventListener('click', onClick);
        doc.removeEventListener('keydown', onKeyDown);
        doc.removeEventListener('keydown', onPanelKeyDown, true);
        doc.removeEventListener('keyup', onKeyUp, true);
        win?.removeEventListener('blur', releaseKeys);
        releaseKeys();
    };
};
