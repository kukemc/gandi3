import React, {useEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {targetById} from '@/vm/engine';
import {canEdit} from '@/collab/session';
import {flushEditors} from '@/paint2/ui/editorSync';
import {getActivePortalDocument} from '@/dock/tearOffBridge';
import {t, tm} from '@/i18n';
import '@/ui/name-dialog.css';
import './rotation-center.css';
import {
    CENTER_ANCHORS, CenterAnchor, CenterFrame, CenterPoint, anchorCenter, displayedCenter,
    formatCenterValue, parseCenter
} from './rotationCenter';
import {canSetCostumeCenter, costumeCenterFrame, findCenterCostume, setCostumeCenters} from './setRotationCenter';

export interface RotationCenterRequest {
    targetId: string;
    referenceId: string;
    selectedIds?: string[];
    scope?: 'current' | 'selected' | 'all';
}

const ANCHOR_NAMES: Record<CenterAnchor, string> = {
    'top-left': tm('左上'),
    top: tm('上边中点'),
    'top-right': tm('右上'),
    left: tm('左边中点'),
    center: tm('正中'),
    right: tm('右边中点'),
    'bottom-left': tm('左下'),
    bottom: tm('底边中点'),
    'bottom-right': tm('右下')
};

interface Entry {
    id: string;
    name: string;
    supported: boolean;
}

const RotationCenterDialog: React.FC<{request: RotationCenterRequest; onClose: () => void}> = ({request, onClose}) => {
    const {targetId, referenceId} = request;
    const [scope, setScope] = useState<'current' | 'selected' | 'all'>(
        request.scope ?? ((request.selectedIds?.length ?? 0) > 1 ? 'selected' : 'current')
    );
    const [selected, setSelected] = useState<string[]>(() =>
        request.selectedIds?.length ? [...request.selectedIds] : [referenceId]);
    const [entries, setEntries] = useState<Entry[]>([]);
    const [frame, setFrame] = useState<CenterFrame | null>(null);
    const [initial, setInitial] = useState<CenterPoint | null>(null);
    const [x, setX] = useState('');
    const [y, setY] = useState('');
    const [anchor, setAnchor] = useState<CenterAnchor | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const dialog = useRef<HTMLDivElement>(null);
    const hostDoc = useRef(getActivePortalDocument()).current;

    useEffect(() => {
        let gone = false;
        const previous = hostDoc.activeElement as HTMLElement | null;
        flushEditors();
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const list: any[] = targetById(targetId)?.getCostumes?.() ?? [];
        setEntries(list.filter(c => c.id !== undefined && c.id !== null).map(c => ({
            id: String(c.id), name: String(c.name ?? ''), supported: canSetCostumeCenter(c)
        })));
        const costume = findCenterCostume(targetId, referenceId);
        const load = async (): Promise<void> => {
            if (!canSetCostumeCenter(costume)) {
                throw new Error(t('此造型不支持在这里设置旋转中心'));
            }
            const next = await costumeCenterFrame(costume);
            if (gone) return;
            const point = displayedCenter(next, costume.rotationCenterX, costume.rotationCenterY);
            setFrame(next);
            setInitial(point);
            setX(formatCenterValue(point.x));
            setY(formatCenterValue(point.y));
        };
        load().catch((err: Error) => {
            if (!gone) setError(err.message);
        });
        dialog.current?.focus();
        return () => {
            gone = true;
            if (previous?.isConnected) previous.focus();
        };
    }, [targetId, referenceId, hostDoc]);

    useEffect(() => {
        if (frame) dialog.current?.querySelector<HTMLInputElement>('input[name="rotation-x"]')?.focus();
    }, [frame]);

    const parsed = parseCenter(x, y);
    const ids = scope === 'all' ? entries.map(e => e.id) :
        scope === 'selected' ? entries.filter(e => selected.includes(e.id)).map(e => e.id) : [referenceId];
    const valid = anchor !== null || parsed !== null;
    const editable = canEdit('edit.costumes');
    const ready = !!frame && valid && ids.length > 0 && !busy && editable;

    const apply = async (): Promise<void> => {
        if (!ready) return;
        setBusy(true);
        setError(null);
        try {
            let result: Awaited<ReturnType<typeof setCostumeCenters>> | null = null;
            if (anchor) {
                result = await setCostumeCenters(targetId, ids, {kind: 'anchor', anchor});
            } else if (parsed) {
                // 没动过的坐标保留原来的精度，显示时的舍入不算修改。
                const point = {
                    x: initial && x === formatCenterValue(initial.x) ? initial.x : parsed.x,
                    y: initial && y === formatCenterValue(initial.y) ? initial.y : parsed.y
                };
                result = await setCostumeCenters(targetId, ids, {kind: 'absolute', point});
            }
            if (result && result.failed && !result.changed) {
                setBusy(false);
                return;
            }
            onClose();
        } catch (err) {
            setError((err as Error).message);
            setBusy(false);
        }
    };

    const chooseAnchor = (next: CenterAnchor): void => {
        if (!frame) return;
        const point = anchorCenter(frame, next);
        setAnchor(next);
        setX(formatCenterValue(point.x));
        setY(formatCenterValue(point.y));
    };

    const reference = entries.find(e => e.id === referenceId);

    return createPortal(
        <div className="name-dialog-backdrop" onMouseDown={e => {
            if (e.target === e.currentTarget && !busy) onClose();
        }}>
            <div
                ref={dialog}
                className="name-dialog rotation-center-dialog"
                role="dialog"
                aria-modal="true"
                aria-label={t('设置旋转中心')}
                tabIndex={-1}
                onMouseDown={e => e.stopPropagation()}
                onKeyDown={e => {
                    e.stopPropagation();
                    if (e.key === 'Escape') {
                        e.preventDefault();
                        if (!busy) onClose();
                    } else if (e.key === 'Tab') {
                        const nodes = Array.from(dialog.current?.querySelectorAll<HTMLElement>(
                            'button:not(:disabled), input:not(:disabled), select:not(:disabled)'
                        ) ?? []);
                        if (!nodes.length) return;
                        const first = nodes[0];
                        const last = nodes[nodes.length - 1];
                        if (e.shiftKey && (hostDoc.activeElement === first || hostDoc.activeElement === dialog.current)) {
                            e.preventDefault();
                            last.focus();
                        } else if (!e.shiftKey && hostDoc.activeElement === last) {
                            e.preventDefault();
                            first.focus();
                        }
                    }
                }}
            >
                <div className="name-dialog-head">{t('设置旋转中心')}</div>
                {reference ? <div className="name-dialog-label">{t('参考造型：{name}', {name: reference.name})}</div> : null}
                <form className="rc-form" onSubmit={e => {
                    e.preventDefault();
                    void apply();
                }}>
                    <fieldset disabled={busy || !frame || !editable}>
                        <div className="rc-coordinates">
                            <label>
                                <span>X</span>
                                <input name="rotation-x" type="text" inputMode="decimal" aria-label={t('旋转中心 X 坐标')}
                                    aria-invalid={!!frame && !valid} value={x}
                                    onChange={e => { setAnchor(null); setX(e.target.value); }} />
                            </label>
                            <label>
                                <span>Y</span>
                                <input name="rotation-y" type="text" inputMode="decimal" aria-label={t('旋转中心 Y 坐标')}
                                    aria-invalid={!!frame && !valid} value={y}
                                    onChange={e => { setAnchor(null); setY(e.target.value); }} />
                            </label>
                        </div>
                        <div className="rc-note">{t('以每张造型图像的左上角为原点，向右、向下为正，单位为舞台单位。')}</div>
                        {frame ? <div className="rc-note">{t('参考造型尺寸：{width} × {height}', {
                            width: formatCenterValue(frame.width / frame.resolution),
                            height: formatCenterValue(frame.height / frame.resolution)
                        })}</div> : null}
                        <div className="rc-presets">
                            <div className="rc-anchors" role="group" aria-label={t('旋转中心预设位置')}>
                                {CENTER_ANCHORS.map(a => (
                                    <button key={a} type="button" title={t(ANCHOR_NAMES[a])} aria-label={t(ANCHOR_NAMES[a])}
                                        aria-pressed={anchor === a} onClick={() => chooseAnchor(a)}><span /></button>
                                ))}
                            </div>
                            <div className="rc-note">
                                {anchor
                                    ? t('预设：{name}。每张造型按各自的尺寸计算位置。', {name: t(ANCHOR_NAMES[anchor])})
                                    : t('输入坐标，或选择一个预设位置。批量使用相同坐标时，每张造型都使用上面的 X 和 Y。')}
                            </div>
                        </div>

                        <label className="rc-scope">
                            <span>{t('应用到')}</span>
                            <select value={scope} onChange={e => setScope(e.target.value as typeof scope)}>
                                <option value="current">{t('仅参考造型')}</option>
                                <option value="selected">{t('指定的造型')}</option>
                                <option value="all">{t('此角色的全部造型（{n} 张）', {n: entries.length})}</option>
                            </select>
                        </label>
                        {scope === 'selected' ? <div className="rc-selection">
                            <div className="rc-selection-tools">
                                <button type="button" onClick={() => setSelected(entries.filter(e => e.supported).map(e => e.id))}>
                                    {t('全选造型')}
                                </button>
                                <button type="button" onClick={() => setSelected([])}>{t('取消全选')}</button>
                            </div>
                            <div className="rc-list">
                                {entries.map(e => (
                                    <label key={e.id} className={e.supported ? '' : 'is-disabled'}>
                                        <input type="checkbox" checked={selected.includes(e.id)} disabled={!e.supported}
                                            onChange={ev => {
                                                const checked = ev.target.checked;
                                                setSelected(now => checked ? [...now.filter(id => id !== e.id), e.id] : now.filter(id => id !== e.id));
                                            }} />
                                        <span>{e.name}</span>
                                    </label>
                                ))}
                            </div>
                        </div> : null}
                        <div className="rc-note">{t('只修改当前角色，图像内容保持不变。立体造型会被跳过。')}</div>
                    </fieldset>
                    {frame && !valid ? <div className="rc-error" role="alert">{t('请输入 -100000 到 100000 之间的数值')}</div> : null}
                    {!editable ? <div className="rc-error" role="alert">{t('没有编辑造型的权限')}</div> : null}
                    {error ? <div className="rc-error" role="alert">{error}</div> : null}
                    <div className="name-dialog-foot">
                        <button type="button" className="is-ghost" disabled={busy} onClick={onClose}>{t('取消')}</button>
                        <button type="submit" className="is-primary" disabled={!ready}>
                            {busy ? t('正在应用…') : t('应用到 {n} 张造型', {n: ids.length})}
                        </button>
                    </div>
                </form>
            </div>
        </div>,
        hostDoc.body
    );
};

export default RotationCenterDialog;
