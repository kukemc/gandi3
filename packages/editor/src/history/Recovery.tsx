/*
 * 编辑器整个出错时的那一页（boot.tsx 用 AppBoundary 包住 App）。
 *
 * React 渲染里一抛错、没人接，整棵树就卸了，用户看到的是一片空白，手里的作品像是没了。其实 VM 还好好的：
 * 作品在内存里，引擎、版本历史的存储都不依赖界面。所以这一页：
 *
 *   1. 一出错就把内存里的作品存成一个版本（「编辑器出错时」），先保住；
 *   2. 给「重新打开编辑器」（只重建界面，作品原样）、「下载当前作品」；
 *   3. 列出这个作品的版本（本机的，在宿主上还有云端和发布的），每个可以下载、或者用它重新打开编辑器。
 *
 * 这一页不碰 dock / 面板 / 主题这些（它们可能正是出错的地方），只用引擎和 restore/store、history/cloud。
 */
import React, {useEffect, useState} from 'react';
import {t} from '@/i18n';
import {engine} from '@/vm/engine';
import {keepProjectIdentityOnce} from '@/agent/operation';
import {listRestorePoints, saveRestorePoint, type RestorePointInfo} from '@/restore/store';
import {cloudState, refreshCloud} from './cloud';
import {bytesOf} from './preview';
import type {Version} from './types';
import './recovery.css';
import {allowTakeOut} from '@/client/sourcePolicy';

export const download = (bytes: ArrayBuffer | Blob, name: string): void => {
    if (!allowTakeOut()) {
        return;
    }
    const blob = bytes instanceof Blob ? bytes : new Blob([bytes], {type: 'application/x.scratch.sb3'});
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'project'}.sb3`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
};

export const when = (at: number): string => new Date(at).toLocaleString(undefined, {
    month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false
});

type Saved = {state: 'saving'} | {state: 'saved'; info: RestorePointInfo} | {state: 'failed'; message: string} | {state: 'empty'};

/** 出错的那一刻存一份。VM 没有舞台（作品还没装好）就不存。 */
const saveCrashVersion = (): Promise<Saved> => {
    try {
        if (!engine.vm?.runtime?.getTargetForStage?.()) return Promise.resolve({state: 'empty'});
    } catch {
        return Promise.resolve({state: 'empty'});
    }
    return saveRestorePoint('risky', t('编辑器出错时的作品'))
        .then(info => ({state: 'saved', info}) as Saved,
            error => ({state: 'failed', message: error instanceof Error ? error.message : String(error)}));
};

export const fromLocal = (row: RestorePointInfo): Version => ({
    id: row.id, source: 'local', kind: row.kind, at: row.at, name: row.kind === 'manual' ? row.label || undefined : undefined,
    summary: row.summary || row.label || '', changes: row.changes ?? []
});

export const titleOf = (v: Version): string =>
    v.name || (v.release ? t('发布 {version}', {version: v.release.version}) : v.summary) || t('小改动');

/** 云端版本、发布记录（宿主有才有），和本机的合在一起按时间排 */
export const withHostVersions = async (local: Version[]): Promise<Version[]> => {
    await refreshCloud().catch(() => undefined);
    const {cloud, releases} = cloudState();
    return [
        ...local,
        ...cloud.map((c): Version => ({id: c.id, source: 'cloud', kind: c.auto ? 'auto' : 'manual', at: c.at,
            name: c.desc || undefined, summary: c.desc, changes: []})),
        ...releases.map((r): Version => ({id: r.id, source: 'release', kind: 'release', at: r.at, summary: '',
            release: {version: r.version, notes: r.notes}, changes: []}))
    ].sort((a, b) => b.at - a.at);
};

export const sourceLabel = (v: Version): string =>
    (v.source === 'cloud' ? t('云端') : v.source === 'release' ? t('发布') : t('本机'));

const CrashScreen: React.FC<{error: Error; saving: Promise<Saved>; onRetry: () => void}> = ({error, saving, onRetry}) => {
    const [saved, setSaved] = useState<Saved>({state: 'saving'});
    const [versions, setVersions] = useState<Version[] | null>(null);
    const [busy, setBusy] = useState<string | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    const [details, setDetails] = useState(false);

    useEffect(() => {
        let alive = true;
        void saving.then(result => {
            if (alive) setSaved(result);
        });
        const load = async (): Promise<void> => {
            await saving;
            const all = await withHostVersions((await listRestorePoints().catch(() => [])).map(fromLocal));
            if (alive) setVersions(all);
        };
        void load();
        return () => {
            alive = false;
        };
    }, [saving]);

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

    const reopenWith = (v: Version): Promise<void> => act(`open:${v.id}`, async () => {
        const bytes = await bytesOf(v);
        keepProjectIdentityOnce();
        await engine.loadProject(bytes);
        onRetry();
    });

    const source = sourceLabel;

    return (
        <div className="grecover" role="alert">
            <div className="grecover-card">
                <h1>{t('编辑器出错了')}</h1>
                <p className="grecover-lead">
                    {saved.state === 'saving' ? t('正在把作品存成一个版本…') :
                        saved.state === 'saved' ? t('作品未丢失，已保存为版本「编辑器出错时的作品」。可重新打开编辑器继续编辑。') :
                            saved.state === 'failed' ? t('无法将当前作品保存为版本（{message}）。请先下载当前作品，再重新打开。', {message: saved.message}) :
                                t('作品尚未加载完成时发生错误。请从下方版本中选择一个重新打开。')}
                </p>
                <div className="grecover-actions">
                    <button type="button" className="is-primary" disabled={!!busy || saved.state === 'saving'} onClick={onRetry}>
                        {t('重新打开编辑器')}
                    </button>
                    {saved.state !== 'empty' ? (
                        <button type="button" disabled={!!busy}
                            onClick={() => void act('download', async () => download(await engine.snapshotProject(), t('出错时的作品')))}>
                            {busy === 'download' ? t('正在打包…') : t('下载当前作品')}
                        </button>
                    ) : null}
                    <button type="button" className="is-ghost" onClick={() => window.location.reload()}>{t('刷新页面')}</button>
                </div>
                {problem ? <p className="grecover-problem">{problem}</p> : null}

                <h2>{t('版本历史')}</h2>
                <div className="grecover-list">
                    {versions === null ? <p className="grecover-empty">{t('正在读取…')}</p> :
                        versions.length === 0 ? <p className="grecover-empty">{t('此作品暂无版本')}</p> :
                            versions.slice(0, 40).map(v => (
                                <div key={`${v.source}:${v.id}`} className="grecover-row">
                                    <span className="grecover-name">{titleOf(v)}</span>
                                    <span className="grecover-meta">{when(v.at)} · {source(v)}</span>
                                    <button type="button" disabled={!!busy}
                                        onClick={() => void act(`dl:${v.id}`, async () => download(await bytesOf(v), titleOf(v)))}>
                                        {busy === `dl:${v.id}` ? t('正在下载…') : t('下载')}
                                    </button>
                                    <button type="button" disabled={!!busy} onClick={() => void reopenWith(v)}>
                                        {busy === `open:${v.id}` ? t('正在打开…') : t('使用此版本重新打开')}
                                    </button>
                                </div>
                            ))}
                </div>

                <button type="button" className="grecover-why" onClick={() => setDetails(d => !d)} aria-expanded={details}>
                    {details ? t('收起出错信息') : t('出错信息')}
                </button>
                {details ? <pre className="grecover-stack">{String(error?.stack || error?.message || error)}</pre> : null}
            </div>
        </div>
    );
};

/** 开发服务器上的探针：window.__gandi3Crash() 让它在渲染里抛一次，走真的出错流程。构建时整段摇掉。 */
const CrashProbe: React.FC = () => {
    const [boom, setBoom] = useState(false);
    useEffect(() => {
        if (!import.meta.env.DEV) return undefined;
        (window as Window & {__gandi3Crash?: () => void}).__gandi3Crash = () => setBoom(true);
        return () => {
            delete (window as Window & {__gandi3Crash?: () => void}).__gandi3Crash;
        };
    }, []);
    if (boom) throw new Error('测试：编辑器在渲染时出错'); // @i18n-ignore
    return null;
};

interface State {
    error: Error | null;
    attempt: number;
    saving: Promise<Saved> | null;
}

/** 包住整个编辑器：出错就换成上面那一页；「重新打开」重建整棵树，作品还在 VM 里。 */
export class AppBoundary extends React.Component<{children: React.ReactNode}, State> {
    constructor(props: {children: React.ReactNode}) {
        super(props);
        this.state = {error: null, attempt: 0, saving: null};
    }

    static getDerivedStateFromError(error: Error): Partial<State> {
        return {error};
    }

    componentDidCatch(error: Error, info: React.ErrorInfo): void {
        // eslint-disable-next-line no-console
        console.error('编辑器出错了', error, info.componentStack);
        this.setState({saving: saveCrashVersion()});
    }

    render(): React.ReactNode {
        const {error, attempt, saving} = this.state;
        if (!error) {
            return <React.Fragment key={attempt}>{this.props.children}{import.meta.env.DEV ? <CrashProbe /> : null}</React.Fragment>;
        }
        return (
            <CrashScreen
                error={error}
                saving={saving ?? Promise.resolve({state: 'saving'} as Saved)}
                onRetry={() => this.setState({error: null, attempt: attempt + 1, saving: null})}
            />
        );
    }
}
