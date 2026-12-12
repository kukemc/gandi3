import React, {useEffect, useReducer, useRef} from 'react';
import type {HostBuildEvent} from '@/client/mode';
import {t} from '@/i18n';

/**
 * 「打包构建」页：打包时整个对话框换成它。
 *
 * 顶上一条总进度，下面每一步一条小进度，再下面是终端。总进度按每一步的权重加起来算，
 * 而不是「第几步 / 一共几步」——下载组件和压缩应用比整理作品慢得多，平均分的话总进度
 * 会在开头冲到一半，然后在最后一步上停很久。
 */

export interface BuildStep {
    step: string;
    label: string;
    weight: number;
    completed: number;
    total: number;
    done: boolean;
    started: boolean;
    /** 这次打包用不到这一步（比如组件已经缓存、作品里没有扩展）：后面的步骤开始了它还没动过。 */
    skipped?: boolean;
}

export interface BuildLogLine {
    at: number;
    text: string;
    level: 'info' | 'warn' | 'error';
}

export interface BuildState {
    steps: BuildStep[];
    logs: BuildLogLine[];
    startedAt: number;
}

const LOG_LIMIT = 2000;

export const emptyBuild = (): BuildState => ({steps: [], logs: [], startedAt: Date.now()});

const stepRatio = (s: BuildStep): number =>
    s.done || s.skipped ? 1 : s.total > 0 ? Math.min(1, Math.max(0, s.completed / s.total)) : 0;

/** 总进度 0..1。 */
export const overallRatio = (steps: BuildStep[]): number => {
    const total = steps.reduce((sum, s) => sum + s.weight, 0);
    if (total <= 0) return 0;
    return steps.reduce((sum, s) => sum + s.weight * stepRatio(s), 0) / total;
};

/** 把一条事件合进状态。纯函数，好测。 */
export const applyBuildEvent = (state: BuildState, event: HostBuildEvent): BuildState => {
    let steps = state.steps;
    if (event.plan) {
        const known = new Map(steps.map(s => [s.step, s]));
        steps = event.plan.map(p => known.get(p.step) ?? {
            step: p.step, label: p.label, weight: p.weight ?? 1, completed: 0, total: 0, done: false, started: false
        });
        for (const s of state.steps) if (!steps.some(x => x.step === s.step)) steps.push(s);
    }
    if (event.step) {
        const index = steps.findIndex(s => s.step === event.step);
        const base: BuildStep = index >= 0 ? steps[index] : {
            step: event.step, label: event.label ?? event.step, weight: 1, completed: 0, total: 0, done: false, started: false
        };
        const next: BuildStep = {
            ...base,
            label: event.label ?? base.label,
            completed: typeof event.completed === 'number' ? event.completed : base.completed,
            total: typeof event.total === 'number' ? event.total : base.total,
            done: base.done || Boolean(event.done),
            started: true,
            skipped: false
        };
        steps = index >= 0 ? steps.map((s, i) => (i === index ? next : s)) : [...steps, next];
        // 后面的步骤开始了：前面还没报完的当它完了（有的步骤只报开头不报结尾），一次都没动过的就是这次用不到，标成跳过。
        const at = steps.findIndex(s => s.step === event.step);
        steps = steps.map((s, i) => {
            if (i >= at || s.done || s.skipped) return s;
            return s.started ? {...s, done: true} : {...s, skipped: true};
        });
    }
    let logs = state.logs;
    if (event.log) {
        logs = [...logs, {at: Date.now(), text: event.log, level: event.level ?? 'info'}];
        if (logs.length > LOG_LIMIT) logs = logs.slice(logs.length - LOG_LIMIT);
    }
    return steps === state.steps && logs === state.logs ? state : {...state, steps, logs};
};

/** 打包成功：没报过进度的步骤（比如作品里没有声音就不会有「预转换音频」）也算完成。 */
export const finishBuild = (state: BuildState): BuildState => ({
    ...state,
    steps: state.steps.map(s => (s.started ? {...s, done: true} : {...s, skipped: true}))
});

const pct = (r: number): string => `${Math.round(r * 100)}%`;

const elapsed = (from: number, at: number): string => {
    const s = Math.max(0, Math.round((at - from) / 1000));
    return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

const BuildProgress: React.FC<{
    state: BuildState;
    title: string;
    failed?: string;
    finished?: boolean;
}> = ({state, title, failed, finished}) => {
    const overall = finished ? 1 : overallRatio(state.steps);
    const stepsList = useRef<HTMLUListElement>(null);
    const terminal = useRef<HTMLDivElement>(null);
    const stick = useRef(true);
    const [, tick] = useReducer((n: number) => n + 1, 0);

    // 计时器：没有新事件的时候用时也要走。
    useEffect(() => {
        if (finished || failed) return undefined;
        const id = window.setInterval(tick, 1000);
        return () => window.clearInterval(id);
    }, [finished, failed]);

    const current = state.steps.find(s => s.started && !s.done);
    // 没开始的不显示，只展示已开始或已完成的步骤，始终吸附到最新进度（旧的已完成项滚到上面）。
    const visibleSteps = state.steps.filter(s => s.started || s.done);

    useEffect(() => {
        const el = stepsList.current;
        if (el) el.scrollTop = el.scrollHeight;
    }, [visibleSteps.length, current?.step, finished, failed]);

    // 终端跟着最新一行走；用户往上翻了就不拽回去。
    useEffect(() => {
        const el = terminal.current;
        if (el && stick.current) el.scrollTop = el.scrollHeight;
    }, [state.logs.length]);

    return (
        <div className="build-page">
            <div className="build-head">
                <div className="build-title">
                    {failed ? t('打包失败') : finished ? t('打包完成') : t('正在打包')}
                    <span className="build-subtitle">{title}</span>
                </div>
                <div className="build-meta">
                    <span>{current ? current.label : finished ? t('全部完成') : t('准备中…')}</span>
                    <span className="build-time">{elapsed(state.startedAt, Date.now())}</span>
                </div>
                <div
                    className={`build-bar is-overall${failed ? ' is-failed' : ''}${finished ? ' is-done' : ''}`}
                    role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(overall * 100)}
                >
                    <span style={{width: pct(overall)}} />
                </div>
                <div className="build-overall-pct">{pct(overall)}</div>
            </div>

            <ul className="build-steps" ref={stepsList} onWheel={e => e.preventDefault()}>
                {visibleSteps.map(s => {
                    const r = stepRatio(s);
                    const failedHere = Boolean(failed && s.started && !s.done);
                    const stateClass = s.skipped ? ' is-skipped' : s.done ? ' is-done' : failedHere ? ' is-failed' : s.started ? ' is-active' : ' is-pending';
                    return (
                        <li key={s.step} className={`build-step${stateClass}`}>
                            <span className="build-step-mark" aria-hidden="true">
                                {failedHere ? '✕' : s.skipped ? '–' : s.done ? '✓' : s.started ? '' : '·'}
                            </span>
                            <span className="build-step-label">{s.label}</span>
                            <span className="build-bar is-step" role="progressbar" aria-valuenow={Math.round(r * 100)}>
                                <span style={{width: pct(s.skipped ? 0 : s.started || s.done ? r : 0)}} />
                            </span>
                            <span className="build-step-pct">
                                {s.skipped ? t('跳过') : s.done ? t('完成') : s.started ? (s.total > 0 ? pct(r) : '…') : t('等待')}
                            </span>
                        </li>
                    );
                })}
            </ul>

            <div
                className="build-terminal g3-selectable" ref={terminal} role="log" aria-live="polite"
                onScroll={e => {
                    const el = e.currentTarget;
                    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
                }}
            >
                {state.logs.length === 0 ? <div className="build-line is-dim">{t('等待输出…')}</div> : null}
                {state.logs.map((line, i) => (
                    <div key={i} className={`build-line is-${line.level}`}>
                        <span className="build-line-time">{elapsed(state.startedAt, line.at)}</span>
                        <span className="build-line-text">{line.text}</span>
                    </div>
                ))}
                {failed ? (
                    <div className="build-line is-error">
                        <span className="build-line-time">{elapsed(state.startedAt, Date.now())}</span>
                        <span className="build-line-text">{failed}</span>
                    </div>
                ) : null}
            </div>
        </div>
    );
};

export default BuildProgress;
