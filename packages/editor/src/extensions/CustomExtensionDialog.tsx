import React, {useEffect, useRef, useState} from 'react';
import type {ExtensionEntry} from './catalogue';
import {install} from './library';
import {hasMarketplace} from './marketplace';
import {encodeExtensionSource, readExtensionFile} from './localExtensionSource';
import {t, tm} from '@/i18n';

type Mode = 'url' | 'file' | 'source';

const MODES: Array<{id: Mode; label: string}> = [
    {id: 'url', label: tm('扩展网址')},
    {id: 'file', label: tm('本地文件')},
    {id: 'source', label: tm('粘贴源码')}
];

const errorMessage = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);

const isFileDrag = (e: React.DragEvent): boolean =>
    Array.from(e.dataTransfer.types).includes('Files');

const CustomExtensionDialog: React.FC<{
    entry: ExtensionEntry;
    onClose: () => void;
    onStart: () => void;
    onFinished: () => void;
    onLateError: (message: string) => void;
}> = ({entry, onClose, onStart, onFinished, onLateError}) => {
    const [mode, setMode] = useState<Mode>('url');
    const [url, setUrl] = useState('');
    const [source, setSource] = useState('');
    const [file, setFile] = useState<{name: string; source: string} | null>(null);
    const [reading, setReading] = useState(false);
    const [installing, setInstalling] = useState(false);
    const [dragging, setDragging] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const readVersion = useRef(0);
    const readingRef = useRef(false);
    const installingRef = useRef(false);
    const active = useRef(true);
    const urlInput = useRef<HTMLInputElement>(null);
    const tabs = useRef<Partial<Record<Mode, HTMLButtonElement | null>>>({});

    useEffect(() => {
        active.current = true;
        const frame = window.requestAnimationFrame(() => urlInput.current?.focus());
        return () => {
            active.current = false;
            readVersion.current++;
            window.cancelAnimationFrame(frame);
        };
    }, []);

    const change = (next: () => void): void => {
        setError(null);
        next();
    };

    const selectMode = (next: Mode): void => change(() => setMode(next));

    const selectFile = async (list: FileList | File[] | null): Promise<void> => {
        if (!list || list.length === 0 || installingRef.current) return;
        const files = Array.from(list);
        const version = ++readVersion.current;
        setMode('file');
        setFile(null);
        setError(null);
        readingRef.current = true;
        setReading(true);
        try {
            const contents = await readExtensionFile(files);
            if (active.current && version === readVersion.current) {
                setFile({name: files[0]!.name, source: contents});
            }
        } catch (err) {
            if (active.current && version === readVersion.current) {
                setError(errorMessage(err));
            }
        } finally {
            if (active.current && version === readVersion.current) {
                readingRef.current = false;
                setReading(false);
            }
        }
    };

    const canSubmit = mode === 'url' ? !!url.trim()
        : mode === 'file' ? !!file : !!source.trim();

    const submit = async (e: React.FormEvent): Promise<void> => {
        e.preventDefault();
        if (installingRef.current || readingRef.current) return;
        setError(null);
        let message: string;
        try {
            /*
             * 网址、扩展集市的扩展 ID、集市页面地址都交给原来的安装流程。
             * 本地文件和粘贴源码使用相同的本地扩展格式，源码随作品保存。
             */
            let target: string;
            if (mode === 'url') {
                target = url.trim();
                if (!target) throw new Error(t('请输入扩展网址或 ID'));
            } else if (mode === 'file') {
                if (!file) throw new Error(t('请选择一个 .js 扩展文件'));
                target = encodeExtensionSource(file.source);
            } else {
                target = encodeExtensionSource(source);
            }
            installingRef.current = true;
            setInstalling(true);
            setDragging(false);
            onStart();
            await install(entry, target);
            if (active.current) {
                active.current = false;
                onClose();
            }
            return;
        } catch (err) {
            message = t('扩展安装失败：{error}', {error: errorMessage(err)});
            if (active.current) setError(message);
            else onLateError(message);
        } finally {
            if (installingRef.current) {
                installingRef.current = false;
                if (active.current) setInstalling(false);
                onFinished();
            }
        }
    };

    const close = (): void => {
        active.current = false;
        readVersion.current++;
        onClose();
    };

    const onTabKey = (e: React.KeyboardEvent, index: number): void => {
        let next: number;
        if (e.key === 'ArrowRight') next = (index + 1) % MODES.length;
        else if (e.key === 'ArrowLeft') next = (index + MODES.length - 1) % MODES.length;
        else if (e.key === 'Home') next = 0;
        else if (e.key === 'End') next = MODES.length - 1;
        else return;
        e.preventDefault();
        const target = MODES[next]!;
        selectMode(target.id);
        tabs.current[target.id]?.focus();
    };

    return (
        <div
            className="extlib-prompt-backdrop"
            role="presentation"
            onDragOver={e => {
                if (!isFileDrag(e)) return;
                e.preventDefault();
                e.stopPropagation();
                e.dataTransfer.dropEffect = installingRef.current ? 'none' : 'copy';
                if (!installingRef.current) setDragging(true);
            }}
            onDragLeave={e => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
            }}
            onDrop={e => {
                if (!isFileDrag(e)) return;
                e.preventDefault();
                e.stopPropagation();
                setDragging(false);
                void selectFile(e.dataTransfer.files);
            }}
        >
            <form
                className="extlib-prompt extlib-custom-prompt"
                role="dialog"
                aria-modal="true"
                aria-labelledby="extlib-prompt-title"
                aria-describedby="extlib-prompt-trust"
                aria-busy={installing || reading}
                onSubmit={submit}
            >
                <h2 id="extlib-prompt-title">{t('安装扩展')}</h2>
                <div className="extlib-prompt-tabs" role="tablist" aria-label={t('扩展安装方式')}>
                    {MODES.map((item, index) => (
                        <button
                            key={item.id}
                            ref={el => { tabs.current[item.id] = el; }}
                            type="button"
                            role="tab"
                            id={`extlib-prompt-tab-${item.id}`}
                            aria-controls="extlib-prompt-panel"
                            aria-selected={mode === item.id}
                            tabIndex={mode === item.id ? 0 : -1}
                            disabled={installing || reading}
                            onClick={() => selectMode(item.id)}
                            onKeyDown={e => onTabKey(e, index)}
                        >
                            {t(item.label)}
                        </button>
                    ))}
                </div>
                <div id="extlib-prompt-panel" role="tabpanel" aria-labelledby={`extlib-prompt-tab-${mode}`}>
                    {mode === 'url' ? (
                        <>
                            <p id="extlib-prompt-help">
                                {hasMarketplace()
                                    ? t('输入扩展网址，或扩展集市中的扩展 ID')
                                    : t('输入扩展网址')}
                            </p>
                            <input
                                ref={urlInput}
                                type="text"
                                value={url}
                                disabled={installing}
                                aria-label={t('扩展网址或 ID')}
                                onChange={e => {
                                    const value = e.target.value;
                                    change(() => setUrl(value));
                                }}
                            />
                        </>
                    ) : mode === 'file' ? (
                        <>
                            <div className={`extlib-prompt-drop${dragging ? ' is-dragging' : ''}`}>
                                <p>{t('将 .js 扩展文件拖到这里')}</p>
                                <label className="extlib-prompt-file">
                                    {t('从文件读取 .js 扩展')}
                                    <input
                                        type="file"
                                        accept=".js,text/javascript,application/javascript"
                                        disabled={installing}
                                        onChange={e => {
                                            const files = Array.from(e.currentTarget.files ?? []);
                                            e.currentTarget.value = '';
                                            void selectFile(files);
                                        }}
                                    />
                                </label>
                            </div>
                            {reading ? <p role="status">{t('正在读取扩展文件…')}</p> : null}
                            {file ? (
                                <>
                                    <p className="extlib-prompt-filename">{file.name}</p>
                                    <textarea
                                        className="extlib-prompt-source"
                                        value={file.source}
                                        aria-label={t('扩展源码')}
                                        rows={7}
                                        spellCheck={false}
                                        readOnly
                                    />
                                </>
                            ) : null}
                        </>
                    ) : (
                        <>
                            <p id="extlib-prompt-help">{t('粘贴完整的 JavaScript 扩展源码')}</p>
                            <textarea
                                className="extlib-prompt-source"
                                value={source}
                                aria-label={t('扩展源码')}
                                rows={9}
                                spellCheck={false}
                                autoCapitalize="off"
                                autoCorrect="off"
                                disabled={installing}
                                onChange={e => {
                                    const value = e.target.value;
                                    change(() => setSource(value));
                                }}
                            />
                        </>
                    )}
                </div>
                {dragging && mode !== 'file' ? (
                    <p role="status">{t('松开即可读取 .js 扩展文件')}</p>
                ) : null}
                {error ? <div className="extlib-error extlib-prompt-error" role="alert">{error}</div> : null}
                <p id="extlib-prompt-trust" className="extlib-prompt-trust">
                    {t('仅安装可信扩展。源码会随作品保存，请勿包含密钥。')}
                </p>
                <div className="extlib-prompt-actions">
                    <button type="button" className="extlib-prompt-cancel" onClick={close}>
                        {t('取消')}
                    </button>
                    <button type="submit" className="extlib-prompt-submit"
                        disabled={!canSubmit || reading || installing}>
                        {installing ? t('安装中…') : t('安装')}
                    </button>
                </div>
            </form>
        </div>
    );
};

export default CustomExtensionDialog;
