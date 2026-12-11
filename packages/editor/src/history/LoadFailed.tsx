/*
 * 作品打不开时的那一页（代替加载界面上的一行红字）。
 *
 * 能修的坏数据 VM 读的时候已经修了（packages/vm/src/serialization/repair-project.js），走到这里的是真修不了的：
 * 文件不是作品、zip 坏了、JSON 截断了。这时用户最怕的是「作品没了」，所以这一页给的是出路，不是报错：
 *
 *   1. 下载这份打不开的原文件（交给别人修，或者自己用别的工具打开）；
 *   2. 列出这个作品的版本（本机的按作品编号找，在宿主上还有云端和发布的），每个能下载、能直接打开；
 *   3. 新建一个空作品继续用编辑器。
 *
 * 本机版本按作品编号（gandi.configs.historyId）认：编号在作品文件里，文件本身能读出 JSON 时才找得到；
 * 读不出来就退回按作品名找（老还原点也是这么认的）。
 */
import React, {useEffect, useState} from 'react';
import {createPortal} from 'react-dom';
import {t} from '@/i18n';
import {engine} from '@/vm/engine';
import {keepProjectIdentityOnce} from '@/agent/operation';
import {readProjectText} from '@/vm/prefetch';
import {clientBridge} from '@/client/mode';
import {allRows, belongsTo, infoOf} from './local';
import {bytesOf} from './preview';
import {download, fromLocal, sourceLabel, titleOf, when, withHostVersions} from './Recovery';
import type {Version} from './types';
import './recovery.css';

export interface LoadFailure {
    /** 打不开的那份文件；宿主没交来文件（下载就失败了）时为 null */
    file: File | null;
    /** 作品名（顶栏上那个） */
    name: string;
    message: string;
    /** 原来的作品还在编辑器里（从文件菜单打开失败）：可以关掉这一页回去 */
    dismissable?: boolean;
}

/** 从作品文件里读出版本历史的编号；读不出来是 null */
const historyIdOf = async (file: File | null): Promise<string | null> => {
    if (!file) return null;
    try {
        const text = await readProjectText(await file.arrayBuffer());
        if (!text) return null;
        // 坏文件常常是截断的 JSON：解析不了就直接在文字里找
        try {
            const id = JSON.parse(text)?.gandi?.configs?.historyId;
            if (typeof id === 'string' && id) return id;
        } catch {
            const match = /"historyId"\s*:\s*"([^"\\]{1,80})"/.exec(text);
            if (match) return match[1];
        }
    } catch {
        // 读不了就按名字找
    }
    return null;
};

const localVersionsOf = async (key: string | null, name: string): Promise<Version[]> => {
    const rows = await allRows().catch(() => []);
    return rows.filter(row => belongsTo(row, key, name)).sort((a, b) => b.at - a.at).map(row => fromLocal(infoOf(row)));
};

const LoadFailed: React.FC<{failure: LoadFailure; onOpened: (title?: string) => void; onClose: () => void}> = (
    {failure, onOpened, onClose}) => {
    const [versions, setVersions] = useState<Version[] | null>(null);
    const [busy, setBusy] = useState<string | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    const [details, setDetails] = useState(false);

    useEffect(() => {
        let alive = true;
        void (async () => {
            const key = await historyIdOf(failure.file);
            const all = await withHostVersions(await localVersionsOf(key, failure.name));
            if (alive) setVersions(all);
        })();
        return () => {
            alive = false;
        };
    }, [failure]);

    const act = async (key: string, work: () => Promise<void>): Promise<void> => {
        setBusy(key);
        setProblem(null);
        try {
            await work();
        } catch (e) {
            setProblem(e instanceof Error ? e.message : String(e));
        } finally {
            setBusy(null);
        }
    };

    const open = (v: Version): Promise<void> => act(`open:${v.id}`, async () => {
        const bytes = await bytesOf(v);
        keepProjectIdentityOnce();
        await engine.loadProject(bytes);
        onOpened();
    });

    return createPortal(
        <div className="grecover" role="alert">
            <div className="grecover-card">
                <h1>{t('作品打不开')}</h1>
                <p className="grecover-lead">
                    {t('这份作品文件已损坏，无法自动修复。可以从下面的版本中选一个打开，或者下载原文件留存。')}
                </p>
                <div className="grecover-actions">
                    {failure.dismissable ? (
                        <button type="button" className="is-primary" disabled={!!busy} onClick={onClose}>
                            {t('返回编辑器')}
                        </button>
                    ) : null}
                    {failure.file ? (
                        <button type="button" disabled={!!busy}
                            onClick={() => void act('download', async () => download(failure.file!, failure.name))}>
                            {t('下载原文件')}
                        </button>
                    ) : null}
                    <button type="button" disabled={!!busy}
                        onClick={() => void act('new', async () => {
                            // 宿主模式下「新作品」是宿主的事（一份文档对一个作品）：原地清空的话，下一次保存会把坏的那份盖成空作品
                            const host = clientBridge();
                            if (host?.newProject) {
                                host.newProject();
                                return;
                            }
                            await engine.loadEmpty();
                            onOpened(t('未命名作品'));
                        })}>
                        {t('新建作品')}
                    </button>
                    {failure.dismissable ? null : (
                        <button type="button" className="is-ghost" onClick={() => window.location.reload()}>{t('刷新页面')}</button>
                    )}
                </div>
                {problem ? <p className="grecover-problem">{problem}</p> : null}

                <h2>{t('版本历史')}</h2>
                <div className="grecover-list">
                    {versions === null ? <p className="grecover-empty">{t('正在读取…')}</p> :
                        versions.length === 0 ? <p className="grecover-empty">{t('此作品暂无版本')}</p> :
                            versions.slice(0, 40).map(v => (
                                <div key={`${v.source}:${v.id}`} className="grecover-row">
                                    <span className="grecover-name">{titleOf(v)}</span>
                                    <span className="grecover-meta">{when(v.at)} · {sourceLabel(v)}</span>
                                    <button type="button" disabled={!!busy}
                                        onClick={() => void act(`dl:${v.id}`, async () => download(await bytesOf(v), titleOf(v)))}>
                                        {busy === `dl:${v.id}` ? t('正在下载…') : t('下载')}
                                    </button>
                                    <button type="button" disabled={!!busy} onClick={() => void open(v)}>
                                        {busy === `open:${v.id}` ? t('正在打开…') : t('打开此版本')}
                                    </button>
                                </div>
                            ))}
                </div>

                <button type="button" className="grecover-why" onClick={() => setDetails(d => !d)} aria-expanded={details}>
                    {details ? t('收起出错信息') : t('出错信息')}
                </button>
                {details ? <pre className="grecover-stack">{failure.message}</pre> : null}
            </div>
        </div>,
        document.body
    );
};

export default LoadFailed;
