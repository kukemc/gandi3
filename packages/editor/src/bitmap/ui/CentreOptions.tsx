import React, {createContext, useMemo, useRef, useState} from 'react';
import {flattenDoc} from '../model/doc';
import {Surface} from '../model/surface';
import {BitmapSession} from './session';
import {RESOLUTION, sheetArea} from '../io/costume';
import {useSession} from './use';
import {targetById} from '@/vm/engine';
import {canEdit} from '@/collab/session';
import RotationCenterDialog from '@/paint/RotationCenterDialog';
import {centerResolution, formatCenterValue, parseCenterValue} from '@/paint/rotationCenter';
import '@/paint/rotation-center.css';
import {t, tm} from '@/i18n';

export interface BitmapCenterHome {
    where: {targetId: string | null; costumeId: string};
    dirty: boolean;
}

export const BitmapCenterContext = createContext<BitmapCenterHome | null>(null);

/** 位图旋转中心工具里的数值输入；坐标和批量设置对话框一致。 */
const CentreOptions: React.FC<{session: BitmapSession}> = ({session}) => {
    const {doc} = useSession(session);
    const home = React.useContext(BitmapCenterContext);
    const targetId = home?.where.targetId ?? null;
    const costumeId = home?.where.costumeId ?? '';
    const target = targetId ? targetById(targetId) : null;
    const costume = target?.getCostumes?.().find((c: {id: unknown}) => String(c.id) === costumeId);
    const [draft, setDraft] = useState<{axis: 'x' | 'y'; text: string; invalid: boolean} | null>(null);
    const cancel = useRef(false);
    const [open, setOpen] = useState(false);

    const art = useMemo(() => {
        const box = Surface.from(flattenDoc(doc), doc.width, doc.height).bounds();
        return box ?? {x: Math.floor(doc.width / 2), y: Math.floor(doc.height / 2), width: 1, height: 1};
        // 只移动旋转中心时不用重新计算图像范围。
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [doc.layers, doc.width, doc.height]);

    const scale = doc.cell / RESOLUTION;
    const origin = doc.origin ?? {x: 0, y: 0};
    const saved = useRef<{x: number; y: number} | null>(null);
    let at = {x: art.x, y: art.y};
    if (home && costume) {
        if (!home.dirty && typeof costume.rotationCenterX === 'number' && typeof costume.rotationCenterY === 'number') {
            const resolution = centerResolution(String(costume.dataFormat), costume.bitmapResolution);
            at = {
                x: doc.centre.x - (costume.rotationCenterX / resolution / scale),
                y: doc.centre.y - (costume.rotationCenterY / resolution / scale)
            };
            saved.current = {x: at.x - origin.x, y: at.y - origin.y};
        } else if (saved.current) {
            at = {x: saved.current.x + origin.x, y: saved.current.y + origin.y};
        } else {
            const sheet = sheetArea(target, costume, doc);
            if (sheet) at = {x: sheet.x + origin.x, y: sheet.y + origin.y};
        }
    }

    const values = {x: (doc.centre.x - at.x) * scale, y: (doc.centre.y - at.y) * scale};
    const readOnly = !canEdit('edit.costumes');

    const commit = (axis: 'x' | 'y'): void => {
        if (cancel.current) {
            cancel.current = false;
            return;
        }
        if (!draft || draft.axis !== axis || readOnly) return;
        if (draft.text === formatCenterValue(values[axis])) {
            setDraft(null);
            return;
        }
        const n = parseCenterValue(draft.text);
        if (n === null) {
            setDraft({...draft, invalid: true});
            return;
        }
        session.finish();
        const now = session.state.doc;
        const currentOrigin = now.origin ?? {x: 0, y: 0};
        const base = axis === 'x'
            ? at.x + currentOrigin.x - origin.x
            : at.y + currentOrigin.y - origin.y;
        const value = base + n / (now.cell / RESOLUTION);
        if (Math.abs(now.centre[axis] - value) > 1e-9) {
            session.named(tm('旋转中心'), () => session.commit({...now, centre: {...now.centre, [axis]: value}}));
        }
        setDraft(null);
    };

    return <>
        <span className="be-hint">{t('点或拖动画布，放旋转中心')}</span>
        <span className="rc-inline">
            {(['x', 'y'] as const).map(axis => (
                <label key={axis}>
                    <span>{axis.toUpperCase()}</span>
                    <input
                        type="text"
                        inputMode="decimal"
                        aria-label={axis === 'x' ? t('旋转中心 X 坐标') : t('旋转中心 Y 坐标')}
                        aria-invalid={draft?.axis === axis && draft.invalid}
                        disabled={readOnly}
                        value={draft?.axis === axis ? draft.text : formatCenterValue(values[axis])}
                        onFocus={() => { cancel.current = false; setDraft({axis, text: formatCenterValue(values[axis]), invalid: false}); }}
                        onChange={e => setDraft({axis, text: e.target.value, invalid: false})}
                        onBlur={() => commit(axis)}
                        onKeyDown={e => {
                            e.stopPropagation();
                            if (e.key === 'Enter') {
                                e.preventDefault();
                                e.currentTarget.blur();
                            } else if (e.key === 'Escape') {
                                e.preventDefault();
                                cancel.current = true;
                                setDraft(null);
                                e.currentTarget.blur();
                            }
                        }}
                    />
                </label>
            ))}
            {draft?.invalid ? <span className="rc-inline-error" role="alert">{t('请输入 -100000 到 100000 之间的数值')}</span> :
                <span className="rc-inline-note">{t('以图像左上角为原点，向右、向下为正。')}</span>}
        </span>
        <button type="button" className="be-text" disabled={readOnly} onClick={() => session.centreOnArt()}>{t('放到画面正中')}</button>
        {targetId && costumeId ? <button type="button" className="be-text" disabled={readOnly} onClick={() => setOpen(true)}>
            {t('批量设置旋转中心…')}
        </button> : null}
        {open && targetId ? <RotationCenterDialog
            request={{targetId, referenceId: costumeId, scope: 'all'}}
            onClose={() => setOpen(false)}
        /> : null}
    </>;
};

export default CentreOptions;
