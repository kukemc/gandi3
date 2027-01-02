import React, {useEffect, useId, useRef, useState} from 'react';
import {t} from '@/i18n';
import {pathTo, type TextNode} from '../model/doc';
import {heldByOthers, onPaintLocks, type Editor} from './useEditor';

/** 属性栏里直接改文字内容；画布实时跟着变，离开输入框时记一步撤销。 */
const TextContentField: React.FC<{editor: Editor; node: TextNode}> = ({editor, node}) => {
    const inputId = useId();
    const [composition, setComposition] = useState<string | null>(null);
    const composing = useRef(false);
    const changed = useRef(false);
    const [, refresh] = useState(0);
    const latest = useRef({editor, id: node.id});
    latest.current = {editor, id: node.id};

    useEffect(() => onPaintLocks(() => refresh(n => n + 1)), []);

    useEffect(() => () => {
        if (changed.current) {
            changed.current = false;
            const current = latest.current;
            current.editor.finishPanelText(current.id);
        }
    }, []);

    const change = (value: string): void => {
        if (value === node.text || (editor.editing && editor.editing !== node.id)) {
            return;
        }
        changed.current = true;
        editor.setPanelText(node.id, value);
    };

    const chain = pathTo(editor.doc.children, node.id);
    const disabled = !chain || chain.some(n => n.locked || n.hidden) || heldByOthers(editor.doc, node.id);

    return (
        <label className="ve-text-content-field" htmlFor={inputId}>
            <span>{t('文本内容')}</span>
            <textarea
                id={inputId}
                className="ve-text-content"
                rows={3}
                value={composition ?? node.text}
                disabled={disabled}
                spellCheck={false}
                onChange={e => {
                    const value = e.target.value;
                    if (composing.current || (e.nativeEvent as InputEvent).isComposing) {
                        setComposition(value);
                    }
                    change(value);
                }}
                onCompositionStart={e => {
                    composing.current = true;
                    setComposition(e.currentTarget.value);
                }}
                onCompositionEnd={e => {
                    if (!composing.current) {
                        return;
                    }
                    composing.current = false;
                    setComposition(null);
                    change(e.currentTarget.value);
                }}
                onBlur={e => {
                    const wasComposing = composing.current;
                    composing.current = false;
                    setComposition(null);
                    const value = e.currentTarget.value;
                    if (wasComposing) {
                        change(value);
                    }
                    const next = e.relatedTarget;
                    if (next instanceof Element && next.closest('.p2-text-input')) {
                        // 回到画布上的同一个输入框，继续这一次改字。
                        changed.current = false;
                        return;
                    }
                    if (changed.current) {
                        changed.current = false;
                        editor.finishPanelText(node.id, wasComposing ? value : undefined);
                    }
                }}
                onKeyDown={e => {
                    e.stopPropagation();
                    if (composing.current || e.nativeEvent.isComposing || e.keyCode === 229) {
                        return;
                    }
                    // 回车换行；Esc 或 Ctrl / Cmd + 回车结束改字。
                    if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) {
                        e.preventDefault();
                        e.currentTarget.blur();
                    }
                }}
                onKeyUp={e => e.stopPropagation()}
                onCut={e => e.stopPropagation()}
                onCopy={e => e.stopPropagation()}
                onPaste={e => e.stopPropagation()}
            />
        </label>
    );
};

export default TextContentField;
