import React, {useEffect, useRef, useState} from 'react';
import type {ExtensionEntry} from './catalogue';
import BlockShelf from './BlockShelf';
import {loadPreview, previewPlan, type PreviewData} from './preview';
import {useSettings} from '@/settings';
import {useThemeRevision} from '@/theme';
import {t} from '@/i18n';
import {docsLink} from '@/i18n/docs';
import docIcon from '@/ui/icons/doc.svg';
import './detail.css';

/**
 * 一个扩展的详情：完整介绍、作者、文档，和它的积木。
 *
 * 盖在扩展库这一页上（同一个层叠上下文，见 detail.css），不是另一页：关掉回到原来的位置，
 * 分类、搜索词、滚动都还在。装 / 卸的按钮和卡片上那颗是同一套状态，由 ExtensionLibrary 传进来。
 *
 * 积木预览的来源和为什么有的扩展只写「安装后可预览」，见 ./preview。
 */

type Preview =
    | {state: 'loading'}
    | {state: 'locked'}
    | {state: 'failed'; message: string}
    | {state: 'ready'; data: PreviewData};

export interface ExtensionDetailProps {
    entry: ExtensionEntry;
    tagLabel: string;
    authors: Array<{name: string; url?: string}>;
    installed: boolean;
    working: boolean;
    /** 装了却卸不掉时的理由（已经是界面语言）。 */
    lockReason: string | null;
    onInstall: () => void;
    onRemove: () => void;
    onClose: () => void;
}

const FOCUSABLE = 'a[href], button:not(:disabled), input, [tabindex]:not([tabindex="-1"])';

/** 失败原因压成一句：扩展抛的错常常是一长串英文，界面上放不下也没用。 */
const brief = (message: string): string => {
    // 「Cannot read properties of undefined」是扩展构造时去摸舞台 / 音频，而预览里没有它们
    if (/Cannot (read|set) propert(y|ies) of undefined/i.test(message)) {
        return t('要在作品里运行才能看到积木');
    }
    return message.length > 90 ? `${message.slice(0, 90)}…` : message;
};

const ExtensionDetail: React.FC<ExtensionDetailProps> = ({
    entry, tagLabel, authors, installed, working, lockReason, onInstall, onRemove, onClose
}) => {
    const {locale} = useSettings();
    const themeRevision = useThemeRevision();
    const dialog = useRef<HTMLElement>(null);
    const [preview, setPreview] = useState<Preview>({state: 'loading'});
    const [retry, setRetry] = useState(0);

    const plan = previewPlan(entry, installed);
    // 卡片列表每次刷新都会重建条目对象；预览只认「是哪个扩展、什么来源」，别因为对象换了就重来
    const latest = useRef(entry);
    latest.current = entry;

    useEffect(() => {
        if (plan === 'locked') {
            setPreview({state: 'locked'});
            return undefined;
        }
        let dead = false;
        let mine: PreviewData | null = null;
        setPreview({state: 'loading'});
        loadPreview(latest.current, plan, () => dead).then(data => {
            if (dead) {
                data.dispose();
                return;
            }
            mine = data;
            setPreview({state: 'ready', data});
        }).catch((err: Error) => {
            if (!dead) {
                setPreview({state: 'failed', message: brief(err?.message || String(err))});
            }
        });
        return () => {
            dead = true;
            mine?.dispose();
        };
    }, [entry.id, entry.name, plan, locale, themeRevision, retry]);

    // 进来时把焦点放进对话框，出去时还给打开它的那张卡片
    useEffect(() => {
        const opener = document.activeElement as HTMLElement | null;
        dialog.current?.focus();
        return () => {
            if (opener && document.contains(opener)) {
                opener.focus({preventScroll: true});
            }
        };
    }, []);

    // Tab 只在对话框里转：后面那页的卡片和按钮此刻不该被键盘够到
    const trap = (e: React.KeyboardEvent): void => {
        if (e.key !== 'Tab' || !dialog.current) {
            return;
        }
        const nodes = Array.from(dialog.current.querySelectorAll<HTMLElement>(FOCUSABLE))
            .filter(node => node.offsetParent !== null);
        if (nodes.length === 0) {
            e.preventDefault();
            return;
        }
        const first = nodes[0];
        const last = nodes[nodes.length - 1];
        const at = document.activeElement;
        if (e.shiftKey && (at === first || at === dialog.current)) {
            e.preventDefault();
            last.focus();
        } else if (!e.shiftKey && at === last) {
            e.preventDefault();
            first.focus();
        }
    };

    const docHref = entry.docURL || entry.helpLink;
    const name = t(entry.name);
    // 引擎三件套的预览在加载脚本，这段时间别让人装：两边同时载同一个脚本会互相踩（见 ./preview）
    const blocked = plan === 'engine' && preview.state === 'loading';
    const lockedOn = installed && Boolean(lockReason);
    const blockCount = preview.state === 'ready' ? preview.data.blocks : 0;

    return (
        <div
            className="extdet-backdrop"
            role="presentation"
            onMouseDown={e => {
                if (e.target === e.currentTarget) {
                    onClose();
                }
            }}
        >
            <section
                ref={dialog}
                className="extdet"
                role="dialog"
                aria-modal="true"
                aria-label={name}
                tabIndex={-1}
                onKeyDown={trap}
            >
                <button
                    type="button"
                    className="extdet-close"
                    onClick={onClose}
                    aria-label={t('关闭')}
                    title={t('关闭')}
                >
                    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                        <path
                            d="M4 4l8 8M12 4l-8 8"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.7"
                            strokeLinecap="round"
                        />
                    </svg>
                </button>

                <div className="extdet-info">
                    <div className="extdet-cover">
                        <img src={entry.iconURL} alt="" decoding="async" />
                        {entry.insetIconURL ? (
                            <img className="extdet-inset" src={entry.insetIconURL} alt="" />
                        ) : null}
                    </div>
                    <h2 className="extdet-title">{name}</h2>
                    <div className="extdet-tags">
                        <span className="extdet-tag">{tagLabel}</span>
                        {entry.bluetoothRequired ? <span className="extdet-tag">{t('蓝牙')}</span> : null}
                        {entry.internetConnectionRequired ? (
                            <span className="extdet-tag">{t('需要联网')}</span>
                        ) : null}
                    </div>
                    <p className="extdet-desc">{t(entry.description)}</p>
                    {authors.length > 0 ? (
                        <div className="extdet-meta">
                            <span className="extdet-meta-key">{t('作者')}</span>
                            <span className="extdet-meta-val">
                                {authors.map((who, i) => (
                                    <React.Fragment key={`${who.name}-${i}`}>
                                        {i > 0 ? <span className="extlib-by-sep" aria-hidden="true" /> : null}
                                        {who.url ? (
                                            <a href={who.url} target="_blank" rel="noopener noreferrer">{t(who.name)}</a>
                                        ) : t(who.name)}
                                    </React.Fragment>
                                ))}
                            </span>
                        </div>
                    ) : null}
                    {docHref ? (
                        <a className="extdet-doc" href={docsLink(docHref)} target="_blank" rel="noopener noreferrer">
                            <img src={docIcon} alt="" />
                            {t('说明文档')}
                        </a>
                    ) : null}
                    <button
                        type="button"
                        className={`extlib-btn extdet-install${installed && !lockedOn ? ' is-installed' : ''}`}
                        disabled={working || lockedOn || blocked}
                        title={lockedOn ? lockReason ?? undefined : undefined}
                        onClick={() => (installed ? onRemove() : onInstall())}
                    >
                        <span className="extlib-btn-text">
                            {working ? t('安装中') : installed ? (
                                <>
                                    <span className="extlib-btn-idle">{t('已安装')}</span>
                                    <span className="extlib-btn-hot">{t('卸载')}</span>
                                </>
                            ) : t('安装')}
                        </span>
                        {working ? (
                            <span className="extlib-btn-dots" aria-hidden="true"><i /><i /><i /></span>
                        ) : null}
                    </button>
                </div>

                <div className="extdet-blocks">
                    <div className="extdet-blocks-head">
                        <span>{t('积木')}</span>
                        {blockCount > 0 ? <span className="extdet-count">{blockCount}</span> : null}
                    </div>
                    {preview.state === 'ready' ? (
                        <BlockShelf preview={preview.data} />
                    ) : (
                        <div className="extdet-note" role="status">
                            {preview.state === 'loading' ? (
                                <span className="extlib-more-dots" aria-hidden="true"><i /><i /><i /></span>
                            ) : null}
                            {preview.state === 'loading' ? t('加载中') : null}
                            {preview.state === 'locked' ? t('安装后可预览') : null}
                            {preview.state === 'failed' ? (
                                <>
                                    <span>{t('无法预览')}</span>
                                    <span className="extdet-note-why">{preview.message}</span>
                                    <button
                                        type="button"
                                        className="extdet-retry"
                                        onClick={() => setRetry(n => n + 1)}
                                    >{t('重试')}</button>
                                </>
                            ) : null}
                        </div>
                    )}
                </div>
            </section>
        </div>
    );
};

export default ExtensionDetail;
