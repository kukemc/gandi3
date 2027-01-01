import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import type {editor as MonacoEditor, IDisposable} from 'monaco-editor';
import {engine} from '@/vm/engine';
import {useThemeRevision} from '@/theme';
import {toast} from '@/ui/toast';
import {t} from '@/i18n';
import {useKeymap} from '@/ui/keymap';
import {getSettings, normalizeFileFontSize, setSetting, useSettings} from '@/settings';
import {canEdit, collabPresence, collabSync, onCollabState} from '@/collab/session';
import {bindFileCursors} from '@/collab/sync/fileCursors';
import {registerFileScroll} from '@/collab/scrolls';
import {revealInTree} from '@/panels/sprites/reveal';
import {getFileById, isTextExtension, useGandiFiles} from './gandiFiles';
import FileMedia, {type MediaStatus} from './FileMedia';
import {onGoto, setSelectionReader, takeGoto} from './gotoRequest';
import {languageLabel, loadMonaco} from './monaco';
import {
    acquireSession, flushSession, releaseSession, saveViewState, takeViewState, useSaveState,
    type FileSession
} from './fileSession';
import Breadcrumb, {type RevealTarget} from './editor/Breadcrumb';
import MaterialInspector, {useMaterial} from './editor/MaterialInspector';
import StatusBar, {type StatusActions, type StatusInfo} from './editor/StatusBar';
import {baseOptions, settingsOptions} from './editor/options';
import {useEditMenu} from './editor/editMenu';
import {applyFileTheme, MONACO_THEME} from './editor/theme';
import {CodeIcon, CopyIcon, EmptyFileIcon, EyeIcon} from './editor/barIcons';
import './files-panel.css';
import './file-editor.css';

export type {RevealTarget};

/**
 * 代码文件编辑器：一个文件、一个 Monaco、路径条在上、状态栏在下。
 *
 * 文件的内容、撤销栈、写回、协作绑定都在会话池里（`fileSession.ts`）；这里只是一个**视图**：
 * 挂上去时从池里取会话、把它的 model 交给编辑器并恢复上次的滚动 / 光标 / 折叠，
 * 离开时把这些存回会话。换文件就是换 model，从不 `setValue`。
 *
 * 同一个文件可以同时开在几个 FileEditor 里（预览 + 钉住、分栏）：它们共用一个 model，
 * 所以撤销栈和内容天然同步；每个视图各有各的滚动和光标。
 */

export interface FileEditorProps {
    /** 要显示的文件（`GandiFile.id`）；空 = 没有打开的文件。 */
    fileId: string | null;
    /** 预览视图（单击打开的那种）。目前只是个标记，编辑行为和固定的一样。 */
    preview?: boolean;
    /** 点路径条上的一段（角色 / 文件夹 / 文件）。不传就在角色栏里显示那一项。 */
    onReveal?: (target: RevealTarget) => void;
    /** 这个视图拿到键盘焦点时。给「聚焦的是哪个文件」这类记录用。 */
    onFocusEditor?: () => void;
    /** 挂上去就把焦点给编辑器。 */
    autoFocus?: boolean;
}

/** 在这个文件里的别人（协作）：按他们汇报的位置筛。 */
const usePeersIn = (fileId: string | null): {name: string; colour: string}[] => {
    const [peers, setPeers] = useState<{name: string; colour: string}[]>([]);
    useEffect(() => {
        let offPresence: () => void = () => undefined;
        const read = (): void => {
            const presence = collabPresence();
            const next = fileId && presence
                ? presence.getPeers().filter(p => p.where?.file === fileId).map(p => ({name: p.name, colour: p.colour}))
                : [];
            setPeers(prev => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
        };
        const hook = (): void => {
            offPresence();
            offPresence = collabPresence()?.onChange(read) ?? (() => undefined);
            read();
        };
        hook();
        const offState = onCollabState(hook);
        return () => {
            offPresence();
            offState();
        };
    }, [fileId]);
    return peers;
};

/** 没有「编辑代码」权限就只读（协作里）。 */
const useCodeReadOnly = (): boolean => {
    const [readOnly, setReadOnly] = useState(() => !canEdit('edit.code'));
    useEffect(() => onCollabState(() => setReadOnly(!canEdit('edit.code'))), []);
    return readOnly;
};

/** 键帽：把 `ctrl+shift+f` 画成一排小键。 */
const ComboKeys: React.FC<{combo: string}> = ({combo}) => (
    <>
        {combo.split('+').filter(Boolean).map((key, i) => (
            <kbd key={`${i}:${key}`}>{key.length > 1 ? key[0].toUpperCase() + key.slice(1) : key.toUpperCase()}</kbd>
        ))}
    </>
);

const FileEditor: React.FC<FileEditorProps> = ({fileId, preview, onReveal = revealInTree, onFocusEditor, autoFocus}) => {
    const files = useGandiFiles();
    const quickOpenCombo = useKeymap()['files.quickOpen'] ?? 'ctrl+p';
    const settings = useSettings();
    const rev = useThemeRevision();
    const readOnly = useCodeReadOnly();
    const host = useRef<HTMLDivElement>(null);
    const editorRef = useRef<MonacoEditor.IStandaloneCodeEditor | null>(null);
    const monacoRef = useRef<typeof import('monaco-editor') | null>(null);
    const [ready, setReady] = useState(false);
    /** 编辑器此刻挂着的会话（状态栏读它的语言、缩进、换行符）。 */
    const [session, setSession] = useState<FileSession | null>(null);
    const mounted = useRef<string | null>(null);
    const onFocusRef = useRef(onFocusEditor);
    onFocusRef.current = onFocusEditor;

    const file = useMemo(() => (fileId ? files.find(f => f.id === fileId) ?? null : null), [files, fileId]);
    // 后缀不是文本的（图片、视频…）不能当文本打开：塞进编辑器是一屏乱码，改一个字再写回去文件就坏了。
    const openable = !file || isTextExtension(file.dataFormat);
    const activeId = file && openable ? file.id : null;
    /** svg 既是文本又是图片：默认当文本编辑，路径条上可以切到图片预览。 */
    const isSvg = file?.dataFormat.toLowerCase() === 'svg';
    const glsl = file?.dataFormat.toLowerCase() === 'glsl' && session?.id === activeId ? session : null;
    const {panel, visual, setVisual} = useMaterial(glsl);
    const [svgPreview, setSvgPreview] = useState(false);
    useEffect(() => setSvgPreview(false), [fileId]);
    const showMedia = Boolean(file) && (!openable || (isSvg && svgPreview));
    const [mediaStatus, setMediaStatus] = useState<MediaStatus | null>(null);

    /* Monaco 的生命周期 ----------------------------------------------------- */

    useEffect(() => {
        let dead = false;
        const disposables: IDisposable[] = [];
        const el = host.current;
        loadMonaco().then(monaco => {
            if (dead || !host.current) {
                return;
            }
            monacoRef.current = monaco;
            // 先把跟着主题走的那套定义好，create 才能按名字用它。
            applyFileTheme(monaco);
            const editor = monaco.editor.create(host.current, {
                ...baseOptions(),
                ...settingsOptions(getSettings(), !canEdit('edit.code')),
                model: null,
                theme: MONACO_THEME,
                // 右键 / 长按出的是我们自己的菜单（useEditMenu），Monaco 那张关掉
                contextmenu: false
            });
            editorRef.current = editor;
            disposables.push(editor.onDidFocusEditorWidget(() => {
                onFocusRef.current?.();
                // 在文件中搜索（Ctrl+Shift+F）拿它选中的字预填。
                setSelectionReader(() => {
                    const sel = editor.getSelection();
                    const model = editor.getModel();
                    return sel && model && !sel.isEmpty() ? model.getValueInRange(sel) : '';
                });
            }));
            setReady(true);
        });
        // Ctrl + 滚轮缩放字号：写进设置，所有编辑器一起变、下次打开还在。
        const onWheel = (e: WheelEvent): void => {
            if (!e.ctrlKey) {
                return;
            }
            e.preventDefault();
            const now = normalizeFileFontSize(getSettings().fileFontSize);
            setSetting('fileFontSize', normalizeFileFontSize(now + (e.deltaY < 0 ? 1 : -1)));
        };
        // 捕获阶段：Monaco 的滚动容器自己会吞掉滚轮事件。
        el?.addEventListener('wheel', onWheel, {passive: false, capture: true});
        return () => {
            dead = true;
            el?.removeEventListener('wheel', onWheel, {capture: true});
            const id = mounted.current;
            if (id) {
                saveViewState(id, editorRef.current?.saveViewState() ?? null);
                releaseSession(id);
                mounted.current = null;
            }
            disposables.forEach(d => d.dispose());
            editorRef.current?.dispose();
            editorRef.current = null;
            monacoRef.current = null;
            setReady(false);
        };
    }, []);

    // 主题（不只是明暗，任何一个颜色）变了就把 Monaco 的那套重新定义一遍。
    useEffect(() => {
        if (monacoRef.current) {
            applyFileTheme(monacoRef.current);
        }
    }, [rev, ready]);

    // 设置、只读状态、主题字体变了：更新选项，不重建编辑器。
    useEffect(() => {
        editorRef.current?.updateOptions(settingsOptions(settings, readOnly));
    }, [settings.fileFontSize, settings.fileWordWrap, settings.fileMinimap, settings.fileLigatures, readOnly, rev, ready]);

    /* 换文件：换 model，不 setValue ------------------------------------------ */

    useEffect(() => {
        const editor = editorRef.current;
        const monaco = monacoRef.current;
        if (!ready || !editor || !monaco) {
            return;
        }
        const previous = mounted.current;
        if (previous === activeId) {
            return;
        }
        if (previous) {
            // 先存这个文件的滚动 / 光标 / 折叠，再放手。
            saveViewState(previous, editor.saveViewState());
            releaseSession(previous);
            mounted.current = null;
        }
        if (!activeId) {
            editor.setModel(null);
            setSession(null);
            return;
        }
        const next = acquireSession(monaco, activeId);
        if (!next) {
            editor.setModel(null);
            setSession(null);
            return;
        }
        mounted.current = activeId;
        editor.setModel(next.model);
        const view = takeViewState(activeId);
        if (view) {
            editor.restoreViewState(view);
        }
        setSession(next);
        if (autoFocus) {
            editor.focus();
        }
    }, [activeId, ready]);

    /* 状态栏的读数 ----------------------------------------------------------- */

    const [cursor, setCursor] = useState({line: 1, column: 1, selected: 0, selectedLines: 0});
    const [indent, setIndent] = useState({insertSpaces: true, tabSize: 2});
    const [language, setLanguage] = useState('');
    const [languageId, setLanguageId] = useState('plaintext');
    useEffect(() => {
        const editor = editorRef.current;
        const monaco = monacoRef.current;
        const model = session?.model;
        if (!ready || !editor || !monaco || !model) {
            return undefined;
        }
        let frame = 0;
        const readCursor = (): void => {
            frame = 0;
            const position = editor.getPosition();
            const selections = editor.getSelections() ?? [];
            let selected = 0;
            let lines = 0;
            for (const sel of selections) {
                if (!sel.isEmpty()) {
                    selected += model.getValueLengthInRange(sel);
                    lines = Math.max(lines, sel.endLineNumber - sel.startLineNumber);
                }
            }
            setCursor({line: position?.lineNumber ?? 1, column: position?.column ?? 1, selected, selectedLines: lines});
        };
        const queue = (): void => {
            if (!frame) {
                frame = requestAnimationFrame(readCursor);
            }
        };
        const readModel = (): void => {
            const o = model.getOptions();
            setIndent({insertSpaces: o.insertSpaces, tabSize: o.tabSize});
            setLanguage(languageLabel(monaco, model.getLanguageId()));
            setLanguageId(model.getLanguageId());
        };
        readCursor();
        readModel();
        const offs = [
            editor.onDidChangeCursorSelection(queue),
            model.onDidChangeOptions(readModel),
            model.onDidChangeLanguage(readModel)
        ];
        return () => {
            cancelAnimationFrame(frame);
            offs.forEach(d => d.dispose());
        };
    }, [session, ready]);

    /* 跳到某一处（在文件中搜索点结果）-------------------------------------------- */

    useEffect(() => {
        const editor = editorRef.current;
        const monaco = monacoRef.current;
        if (!ready || !editor || !monaco || !session) {
            return undefined;
        }
        let clear = 0;
        let decorations: MonacoEditor.IEditorDecorationsCollection | null = null;
        const apply = (): void => {
            // 同一个文件可能开在几个视图里：只有看得见的那个接这次跳转。
            const dom = editor.getDomNode();
            if (!dom || dom.getBoundingClientRect().width === 0) {
                return;
            }
            const goto = takeGoto(session.id);
            if (!goto) {
                return;
            }
            setVisual(false);
            const model = editor.getModel();
            if (!model) {
                return;
            }
            const line = Math.min(Math.max(goto.line, 1), model.getLineCount());
            const column = Math.min(Math.max(goto.column, 1), model.getLineMaxColumn(line));
            const range = new monaco.Range(line, column, line, Math.min(column + goto.length, model.getLineMaxColumn(line)));
            editor.setSelection(range);
            editor.revealRangeInCenter(range, monaco.editor.ScrollType.Immediate);
            editor.focus();
            window.clearTimeout(clear);
            decorations?.clear();
            decorations = editor.createDecorationsCollection([{range, options: {inlineClassName: 'fe-goto-hit'}}]);
            clear = window.setTimeout(() => decorations?.clear(), 2200);
        };
        apply();
        const off = onGoto(id => {
            if (id === session.id) {
                apply();
                // 标签刚被激活时编辑器还没排好版（宽度为 0）：隔一会儿再试一次。
                window.setTimeout(apply, 150);
            }
        });
        return () => {
            off();
            window.clearTimeout(clear);
            decorations?.clear();
        };
    }, [session, ready]);

    /* 协作：别人的光标、滚动跟随 --------------------------------------------- */

    const [ydoc, setYdoc] = useState(() => collabSync()?.doc ?? null);
    useEffect(() => onCollabState(() => setYdoc(collabSync()?.doc ?? null)), []);
    useEffect(() => {
        const editor = editorRef.current;
        const monaco = monacoRef.current;
        if (!ready || !editor || !monaco || !session || !ydoc) {
            return undefined;
        }
        // 别人的光标、选区：画在编辑器里，名字和颜色沿用协作头像。
        return bindFileCursors(editor, monaco, session.id);
    }, [session, ready, ydoc]);

    /*
     * 滚动位置给跟随用（collab/scrolls）。
     *
     * Monaco 自己管视口，DOM 里没有 scrollTop 可读，通用的滚动同步够不着它，所以在这里登记一对
     * 读 / 写。按「最上面是第几行」记，不按像素：两边窗口宽度、字号、折行都不同，同一个像素落在不同的行上。
     * 不在协作里、没人跟随时没人调它们，不花任何开销。
     */
    useEffect(() => {
        const ed = editorRef.current;
        const monaco = monacoRef.current;
        if (!ready || !ed || !monaco || !session) {
            return undefined;
        }
        const fileId2 = session.id;
        const lineHeightOf = (): number => ed.getOption(monaco.editor.EditorOption.lineHeight) as number;
        return registerFileScroll(
            () => {
                if (!ed.getModel()) {
                    return null;
                }
                const top = ed.getScrollTop();
                const lineHeight = lineHeightOf();
                // 视口最上面那一行，和那一行被滚掉的比例（让对方也能平滑滚，不是一行一跳）。
                const line = Math.max(1, Math.floor(top / lineHeight) + 1);
                return {
                    file: fileId2,
                    line,
                    frac: Math.round(((top / lineHeight) - Math.floor(top / lineHeight)) * 1000) / 1000,
                    left: Math.round(ed.getScrollLeft())
                };
            },
            want => {
                // 对方开的不是我开着的这个文件：跟随换文件还在路上，换完下一帧会再落。
                if (want.file !== fileId2 || !ed.getModel()) {
                    return;
                }
                const top = Math.round((want.line - 1 + want.frac) * lineHeightOf());
                if (Math.abs(ed.getScrollTop() - top) > 1) {
                    ed.setScrollTop(top);
                }
                if (Math.abs(ed.getScrollLeft() - want.left) > 1) {
                    ed.setScrollLeft(want.left);
                }
            }
        );
    }, [session, ready]);

    /* 路径条上的动作 --------------------------------------------------------- */

    const installExtension = useCallback(() => {
        if (!file) {
            return;
        }
        // 先把当前内容落地，装的是 VM 里那一份而不是编辑器里那一份。
        flushSession(file.id);
        const text = engine.vm.getGandiAssetById(file.id)?.asset?.decodeText?.() ?? '';
        toast.info(t('正在安装 {name}…', {name: file.fileName}));
        engine.vm.extensionManager
            // Must match the local-extension prefix accepted by ExtensionManager.
            .loadExtensionURL(`data:text/javascript;charset=utf-8,${encodeURIComponent(text)}`)
            .then(() => toast.info(t('已安装 {name}', {name: file.fileName})))
            .catch((err: Error) => toast.warn(t('安装失败：{msg}', {msg: err.message})));
    }, [file]);

    const copyPath = (): void => {
        const f = file ? getFileById(file.id) : null;
        if (!f) {
            return;
        }
        navigator.clipboard?.writeText(f.path)
            .then(() => toast.info(t('已复制 {path}', {path: f.path})))
            .catch(() => toast.warn(t('复制失败')));
    };

    /*
     * 缩进、语言只改这个 model（会话里），不改文件内容：缩进影响之后输入和 Tab 键，语言只是高亮和补全，
     * 重新打开文件按后缀认。
     */
    const actions = useMemo<StatusActions>(() => ({
        setIndent: (insertSpaces, tabSize) => session?.model.updateOptions({
            insertSpaces, tabSize, indentSize: insertSpaces ? tabSize : 'tabSize'
        }),
        setLanguage: id => {
            if (session && monacoRef.current) {
                monacoRef.current.editor.setModelLanguage(session.model, id);
            }
        },
        listLanguages: () => {
            const seen = new Set<string>();
            return (monacoRef.current?.languages.getLanguages() ?? [])
                .filter(l => !seen.has(l.id) && seen.add(l.id))
                .map(l => ({id: l.id, label: languageLabel(monacoRef.current!, l.id)}))
                .sort((a, b) => a.label.localeCompare(b.label));
        }
    }), [session]);

    const editMenu = useEditMenu(ready ? editorRef.current : null);
    const save = useSaveState(activeId);
    const peers = usePeersIn(activeId);
    const info: StatusInfo = {
        ...cursor,
        language,
        languageId,
        insertSpaces: indent.insertSpaces,
        tabSize: indent.tabSize,
        eol: session?.eol ?? 'LF',
        save: save.state,
        saveError: save.error,
        readOnly,
        peers
    };

    return (
        <div className={`gf${preview ? ' is-preview' : ''}`} data-file-id={file?.id}>
            <div className="gf-main">
                <div className="gf-bar">
                    <span className="gf-open">
                        <Breadcrumb file={file} onReveal={onReveal} />
                    </span>
                    {glsl && !visual && !readOnly && <button type="button" className="gf-install gm-api"
                        title={t('在光标处补全着色器入口、参数或函数。输入字段名前的点也会提示。')}
                        onClick={() => {
                            const editor = editorRef.current;
                            if (!editor || editor.getModel() !== glsl.model) return;
                            editor.focus();
                            const pos = editor.getPosition();
                            if (pos) editor.setPosition(pos);
                            editor.trigger('shader-api', 'editor.action.triggerSuggest', {});
                        }}>{t('代码提示')}</button>}
                    {glsl && panel && <button type="button" className="gf-install gm-toggle" onClick={() => {
                        setVisual(!visual);
                        if (visual) requestAnimationFrame(() => editorRef.current?.focus());
                    }}>{visual ? t('源码') : panel.material && !panel.overlay ? t('材质') : t('参数与预览')}</button>}
                    {file?.kind === 'Extension' ? (
                        <button
                            type="button"
                            className="gf-install"
                            title={t('将此文件作为扩展添加到当前作品')}
                            onClick={installExtension}
                        >{t('添加到作品')}</button>
                    ) : null}
                    {isSvg ? (
                        <button
                            type="button"
                            className="gf-tool gf-toggle"
                            title={svgPreview ? t('源码') : t('预览')}
                            aria-label={svgPreview ? t('源码') : t('预览')}
                            onClick={() => setSvgPreview(on => !on)}
                        >{svgPreview ? <CodeIcon /> : <EyeIcon />}</button>
                    ) : null}
                    {file ? (
                        <button
                            type="button"
                            className="gf-tool gf-copy"
                            title={t('复制路径，旧版扩展可以用它读这个文件')}
                            aria-label={t('复制路径')}
                            onClick={copyPath}
                        ><CopyIcon /></button>
                    ) : null}
                </div>
                <div className="gf-body">
                    {/*
                      * 编辑器一直挂着，换文件只是换 model：撤销历史、折叠、滚动都跟着文件走，不跟着编辑器丢。
                      */}
                    <div className="gf-editor" ref={host} style={visual ? {visibility: 'hidden'} : undefined} />
                    {visual && glsl && panel && editorRef.current && (
                        <MaterialInspector key={glsl.id} session={glsl} editor={editorRef.current}
                            panel={panel} readOnly={readOnly} save={save.state} />
                    )}
                    {!ready ? <div className="gf-loading">{t('正在加载编辑器…')}</div> : null}
                    {file && showMedia ? <FileMedia file={file} onStatus={setMediaStatus} /> : null}
                    {ready && !file ? (
                        <div className="gf-empty">
                            <EmptyFileIcon />
                            <strong>{t('选择文件')}</strong>
                            <span className="gf-empty-hint">
                                <ComboKeys combo={quickOpenCombo} />
                                {t('转到文件')}
                            </span>
                        </div>
                    ) : null}
                </div>
                {file && showMedia
                    ? <StatusBar info={info} media={mediaStatus?.items ?? []} />
                    : session ? <StatusBar info={info} actions={actions} /> : null}
            </div>
            {editMenu}
        </div>
    );
};

export default FileEditor;
