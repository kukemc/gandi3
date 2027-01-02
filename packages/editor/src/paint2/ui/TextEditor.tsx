import React, {useEffect, useRef} from 'react';
import {findNode, matrixTo, textFont, textLayout} from '../model/doc';
import {apply, scaleOf, vec} from '../model/geom';
import {toScreen} from '../render/viewport';
import {Editor} from './useEditor';
import {isPaintTextInput} from './keyboard';
import {askedAt, isAsking} from '@/ui/pickSource';

/**
 * 改字的时候盖在画布上的那个输入框。
 *
 * 画布是一张 canvas，上面没有可以放光标的东西，所以改字要么自己实现光标、选
 * 区、输入法候选框，要么借一个真的 textarea。借。输入法这一条尤其决定性：中
 * 文、日文的候选框只会跟着真实的输入框走，自己画的假光标旁边永远不会出现候选
 * 列表。
 *
 * 框子按当前缩放和节点的变换摆到文字正上方，字体字号跟节点一致，于是打字时看
 * 到的就是最终的样子 —— 不是「在别处编辑，回来才知道效果」。
 */

/**
 * 点到这里不算「不要这个文字块了」：右侧属性栏，以及属性栏弹出来的菜单、浮层和取色器。
 *
 * 新建的空文字块在输入框失焦时会被清掉。可是想先在属性栏里挑好字体、字号再打字的话，
 * 点属性栏本身就会让输入框失焦 —— 文字块当场没了（GANDI-920）。
 */
const PROPERTY_UI = '.ve-scroll, .p2-select-menu, .p2-pop, .cp';
const inPropertyUi = (target: EventTarget | null): boolean =>
    target instanceof Element && Boolean(target.closest(PROPERTY_UI));

const TextEditor: React.FC<{editor: Editor}> = ({editor}) => {
    const box = useRef<HTMLTextAreaElement>(null);
    /** 指针此刻按在属性栏上：数字框会 preventDefault，失焦拖到松手才发生，relatedTarget 不一定可靠。 */
    const propertyPress = useRef(false);
    const id = editor.editing;
    const inPanel = useRef(editor.textEditingInPanel);
    inPanel.current = editor.textEditingInPanel;
    const endEditing = editor.endEditing;
    const node = id ? findNode(editor.doc, id) : null;

    /*
     * 一进编辑就把光标放到末尾，接着上次打。
     *
     * 等一帧再抢焦点：这个框是在 pointerdown 里冒出来的，那一轮的默认动作还没
     * 走完，同一帧里 focus 会被随后的默认聚焦顶掉。
     */
    useEffect(() => {
        if (!id) {
            return;
        }
        const frame = requestAnimationFrame(() => {
            const el = box.current;
            if (el) {
                const active = el.ownerDocument.activeElement;
                // 从属性栏开始改字，或用户已经点进属性栏，不抢属性栏的焦点。
                if (inPanel.current || active?.classList.contains('ve-text-content')) {
                    return;
                }
                el.focus();
                el.setSelectionRange(el.value.length, el.value.length);
            }
        });
        return () => cancelAnimationFrame(frame);
    }, [id]);

    /*
     * 失焦之后输入框可能还留着（焦点去了属性栏）。这时再点画布、工具条、图层，
     * 输入框不会再失焦一次，所以由这里的按下收工：空的照旧清掉。Esc 同理。
     */
    useEffect(() => {
        if (!id) {
            return;
        }
        const doc = box.current?.ownerDocument ?? document;
        const down = (e: PointerEvent): void => {
            const target = e.target;
            if (box.current && target instanceof Node && box.current.contains(target)) {
                propertyPress.current = false;
                return;
            }
            if (inPropertyUi(target)) {
                propertyPress.current = true;
                return;
            }
            // 取色器让画布取色：这一下按在画布上是取颜色，不是离开文字。
            if (askedAt(target)) {
                propertyPress.current = true;
                return;
            }
            propertyPress.current = false;
            endEditing();
        };
        const up = (): void => {
            // 松手之后才失焦的（preventDefault 过的按下），留到下一轮再清记号。
            setTimeout(() => {
                propertyPress.current = false;
            }, 0);
        };
        const key = (e: KeyboardEvent): void => {
            if (e.key !== 'Escape' || doc.activeElement === box.current) {
                return;
            }
            // dock 只看 defaultPrevented 决定是否退出最大化；这一下 Esc 还在处理改字，面板要留着。
            e.preventDefault();
            const active = doc.activeElement;
            if (inPropertyUi(active)) {
                // 开着的下拉、浮层，以及属性栏里正在输入的框，先让它们自己处理 Esc。
                if (isAsking() || doc.querySelector('.p2-select-menu, .p2-pop, .cp') || isPaintTextInput(active)) {
                    return;
                }
            }
            endEditing();
        };
        doc.addEventListener('pointerdown', down, true);
        doc.addEventListener('pointerup', up, true);
        doc.addEventListener('keydown', key, true);
        return () => {
            doc.removeEventListener('pointerdown', down, true);
            doc.removeEventListener('pointerup', up, true);
            doc.removeEventListener('keydown', key, true);
        };
    }, [id, endEditing]);

    if (!id || !node || node.kind !== 'text') {
        return null;
    }

    const matrix = matrixTo(editor.doc, id);
    const origin = toScreen(editor.view, apply(matrix, vec(0, 0)));
    const scale = scaleOf(matrix) || 1;
    const zoom = editor.view.matrix.a * scale;
    const colour = node.fills.find(f => f.kind === 'solid' && f.on !== false);
    const ma = matrix.a / scale;
    const mb = matrix.b / scale;
    const mc = matrix.c / scale;
    const md = matrix.d / scale;
    const rotated = Math.abs(ma - 1) > 1e-4 || Math.abs(mb) > 1e-4 ||
        Math.abs(mc) > 1e-4 || Math.abs(md - 1) > 1e-4;

    /*
     * 框子按行盒摆，不按基线摆。
     *
     * 文字节点的原点是首行行盒的左上角，而 textarea 的内容盒顶边也正是首行行
     * 盒的顶边（padding 和 border 都清成 0 了），所以顶边直接对着原点就行 ——
     * 以前这里减一个「猜」出来的升部（0.8em），画布上的字和框里的字就差了大半
     * 行，看起来像文字跑到包围盒外面去了。
     *
     * 行高设成和渲染一样的像素值，CSS 分半行距的算法就和 doc.ts 算基线的算法
     * 是同一条，两边的每一行都落在同一条基线上。
     */
    const {width, lineHeight, baselines} = textLayout(node);
    const align = node.align ?? 'left';
    // 光标停在末尾时要有地方站，否则会被 overflow: hidden 切掉。
    const boxWidth = (width * zoom) + 2;
    const anchor = align === 'center' ? boxWidth / 2 : align === 'right' ? boxWidth : 0;

    return (
        <textarea
            ref={box}
            className="p2-text-input"
            value={node.text}
            spellCheck={false}
            style={{
                left: origin.x - anchor,
                top: origin.y,
                width: boxWidth,
                height: baselines.length * lineHeight * zoom,
                ...(rotated ? {
                    transformOrigin: `${anchor}px 0px`,
                    transform: `matrix(${ma}, ${mb}, ${mc}, ${md}, 0, 0)`
                } : {}),
                font: textFont(node, zoom),
                lineHeight: `${lineHeight * zoom}px`,
                letterSpacing: `${(node.letterSpacing ?? 0) * zoom}px`,
                textAlign: align,
                /*
                 * 字只由画布画一份，框里的字透明，只留光标和选区。
                 *
                 * 框里再画一遍的话，两份字靠的是两套排版（canvas 和 CSS）：字体回退、
                 * emoji 宽度、缩放取整稍有不同就错开，看着就是重影；描边、阴影、渐变
                 * 这些框里也画不出来，盖在画布那份上面反而把最终效果挡住了。
                 */
                color: 'transparent',
                caretColor: colour && colour.kind === 'solid' ? colour.colour : 'var(--g-accent)'
            }}
            onChange={e => editor.setText(id, e.target.value)}
            onBlur={e => {
                if (inPropertyUi(e.relatedTarget) || propertyPress.current || isAsking()) {
                    return;
                }
                editor.endEditing();
            }}
            onPointerDown={e => e.stopPropagation()}
            onKeyDown={e => {
                // Esc 收工；回车要能换行，所以不能拿它当确认。
                if (e.key === 'Escape') {
                    e.preventDefault();
                    editor.endEditing();
                }
                e.stopPropagation();
            }}
        />
    );
};

export default TextEditor;
