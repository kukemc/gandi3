import {engine, targetById} from '@/vm/engine';
import {canEdit} from '@/collab/session';
import {flushEditors, editorHistoryPositions} from '@/paint2/ui/editorSync';
import {bytesOfURI, loadImage} from '@/bitmap/io/costume';
import {hasSource, pngSize, pngWithCentre} from '@/bitmap/io/source';
import {gifInfo, mediaKindOfCostume} from '@/vm/mediaCostume';
import {toast} from '@/ui/toast';
import {t} from '@/i18n';
import {batchBusy, recordCostumeStep} from './batchCostumes';
import {
    CenterFrame, CenterSetting, centerResolution, rendererCenter, storedCenter, svgCenterFrame, validCenterValue
} from './rotationCenter';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

const vectorFormats = ['svg'];
const rasterFormats = ['png', 'jpg', 'jpeg', 'bmp', 'gif', 'mp4', 'webm'];

export const canSetCostumeCenter = (costume: Any): boolean => {
    if (!costume || !costume.asset || costume.solid || costume.broken || costume.assetUnInit || costume.isRuntimeAsyncLoad) {
        return false;
    }
    const format = String(costume.dataFormat ?? '').toLowerCase();
    return vectorFormats.includes(format) || rasterFormats.includes(format);
};

export const findCenterCostume = (targetId: string, costumeId: string): Any =>
    targetById(targetId)?.getCostumes?.().find((c: Any) => String(c.id) === costumeId) ?? null;

const bytesOf = (costume: Any): Uint8Array | null => {
    const data = costume.asset?.data;
    if (data instanceof Uint8Array) return data;
    const uri = costume.asset?.encodeDataURI?.();
    return uri ? bytesOfURI(uri) : null;
};

export const costumeCenterFrame = async (costume: Any): Promise<CenterFrame> => {
    const format = String(costume.dataFormat ?? '').toLowerCase();
    if (format === 'svg') {
        const svg: string = costume.asset?.decodeText?.() ?? '';
        if (!svg) throw new Error(t('无法读取此造型：{message}', {message: String(costume.name ?? '')}));
        return svgCenterFrame(svg, costume.size);
    }
    const resolution = centerResolution(format, costume.bitmapResolution);
    let size: readonly number[] | null = null;
    const bytes = bytesOf(costume);
    if (format === 'png' && bytes) size = pngSize(bytes);
    if (format === 'gif' && bytes) {
        const gif = gifInfo(bytes);
        if (gif) size = [gif.width, gif.height];
    }
    if (!size && Array.isArray(costume.size) && costume.size[0] > 0 && costume.size[1] > 0) {
        size = costume.size;
    }
    if (!size) {
        const renderer = engine.vm.runtime.renderer;
        const rendered = renderer && typeof costume.skinId === 'number' ? renderer.getSkinSize(costume.skinId) : null;
        if (rendered && rendered[0] > 0 && rendered[1] > 0) {
            size = [rendered[0] * resolution, rendered[1] * resolution];
        }
    }
    if (!size && !mediaKindOfCostume(costume)) {
        const image = await loadImage(costume.asset?.encodeDataURI?.() ?? '');
        size = [image.naturalWidth, image.naturalHeight];
    }
    if (!size) throw new Error(t('无法读取此造型：{message}', {message: String(costume.name ?? '')}));
    return {x: 0, y: 0, width: size[0], height: size[1], resolution};
};

interface State {
    costumeId: string;
    asset: Any;
    assetId: Any;
    dataFormat: string;
    bitmapResolution: Any;
    x: number | undefined;
    y: number | undefined;
    frame: CenterFrame;
}

const stateOf = (costume: Any, frame: CenterFrame): State => ({
    costumeId: String(costume.id),
    asset: costume.asset,
    assetId: costume.assetId,
    dataFormat: costume.dataFormat,
    bitmapResolution: costume.bitmapResolution,
    x: costume.rotationCenterX,
    y: costume.rotationCenterY,
    frame
});

const matches = (costume: Any, state: State): boolean =>
    !!costume && costume.assetId === state.assetId && costume.dataFormat === state.dataFormat &&
    costume.bitmapResolution === state.bitmapResolution &&
    costume.rotationCenterX === state.x && costume.rotationCenterY === state.y;

const write = (
    targetId: string, costumeId: string, frame: CenterFrame,
    x: number | undefined, y: number | undefined,
    extra: {asset?: Any; bytes?: Uint8Array; restore?: boolean}
): void => {
    const width = frame.width / frame.resolution;
    const height = frame.height / frame.resolution;
    const center = rendererCenter(frame, {
        x: typeof x === 'number' ? x : frame.x + (frame.width / 2),
        y: typeof y === 'number' ? y : frame.y + (frame.height / 2)
    });
    engine.vm.updateCostumeRotationCenterById(
        targetId, costumeId, x, y,
        {
            ...extra,
            origin: 'batch',
            rendererCenter: [
                typeof x === 'number' ? center[0] : width / 2,
                typeof y === 'number' ? center[1] : height / 2
            ]
        }
    );
};

let applying = false;

export interface CenterResult {
    changed: number;
    skipped: number;
    failed: number;
}

/** 一次修改多个造型；图像不变，整批作为一步撤销。 */
export const setCostumeCenters = async (
    targetId: string, costumeIds: readonly string[], setting: CenterSetting
): Promise<CenterResult> => {
    if (!canEdit('edit.costumes')) throw new Error(t('没有编辑造型的权限'));
    if (setting.kind === 'absolute' && (!validCenterValue(setting.point?.x) || !validCenterValue(setting.point?.y))) {
        throw new Error(t('请输入 -100000 到 100000 之间的数值'));
    }
    if (applying || batchBusy()) throw new Error(t('上一次批量修改尚未完成'));
    applying = true;
    const result: CenterResult = {changed: 0, skipped: 0, failed: 0};
    const label = t('设置旋转中心');
    let error: string | null = null;
    try {
        flushEditors();
        const target = targetById(targetId);
        if (!target) throw new Error(t('角色已不存在'));
        const positions = editorHistoryPositions();
        const prepared: {before: State; x: number; y: number; bytes: Uint8Array | null}[] = [];
        let since = performance.now();
        for (const id of new Set(costumeIds.map(String))) {
            const costume = findCenterCostume(targetId, id);
            if (!canSetCostumeCenter(costume)) {
                result.skipped++;
                continue;
            }
            try {
                // eslint-disable-next-line no-await-in-loop
                const frame = await costumeCenterFrame(costume);
                const before = stateOf(costume, frame);
                const next = storedCenter(frame, setting);
                if (before.x === next.x && before.y === next.y) {
                    result.skipped++;
                    continue;
                }
                let bytes: Uint8Array | null = null;
                if (String(costume.dataFormat).toLowerCase() === 'png') {
                    const data = bytesOf(costume);
                    if (data && hasSource(data)) {
                        // eslint-disable-next-line no-await-in-loop
                        bytes = await pngWithCentre(data, next.x, next.y);
                        if (!bytes) {
                            throw new Error(t('无法读取此造型：{message}', {message: String(costume.name ?? '')}));
                        }
                    }
                }
                prepared.push({before, x: next.x, y: next.y, bytes});
            } catch (err) {
                result.failed++;
                error = (err as Error).message;
            }
            if (performance.now() - since >= 100) {
                // eslint-disable-next-line no-await-in-loop
                await new Promise(resolve => window.setTimeout(resolve, 0));
                since = performance.now();
            }
        }
        if (!canEdit('edit.costumes')) throw new Error(t('没有编辑造型的权限'));
        if (targetById(targetId) !== target) throw new Error(t('角色已不存在'));

        const changes: {before: State; after: State}[] = [];
        for (const item of prepared) {
            const {before} = item;
            const costume = findCenterCostume(targetId, before.costumeId);
            if (!matches(costume, before) || !canSetCostumeCenter(costume)) {
                result.skipped++;
                continue;
            }
            try {
                write(targetId, before.costumeId, before.frame, item.x, item.y, item.bytes ? {bytes: item.bytes} : {});
                const now = findCenterCostume(targetId, before.costumeId);
                if (now) {
                    changes.push({before, after: stateOf(now, before.frame)});
                    result.changed++;
                }
            } catch (err) {
                result.failed++;
                error = (err as Error).message;
            }
        }

        if (changes.length) {
            recordCostumeStep(targetId, label, undo => {
                if (!canEdit('edit.costumes')) throw new Error(t('没有编辑造型的权限'));
                let skipped = 0;
                for (const change of changes) {
                    const from = undo ? change.after : change.before;
                    const to = undo ? change.before : change.after;
                    const costume = findCenterCostume(targetId, to.costumeId);
                    if (!matches(costume, from)) {
                        skipped++;
                        continue;
                    }
                    write(targetId, to.costumeId, to.frame, to.x, to.y, {
                        restore: true,
                        ...(from.assetId !== to.assetId ? {asset: to.asset} : {})
                    });
                    const now = findCenterCostume(targetId, to.costumeId);
                    if (now) {
                        if (undo) change.before = stateOf(now, to.frame);
                        else change.after = stateOf(now, to.frame);
                    }
                }
                if (skipped) {
                    toast.info(undo
                        ? t('已撤销{label}；{skipped} 张在之后被修改过，未处理', {label, skipped})
                        : t('已重做{label}；{skipped} 张在之后被修改过，未处理', {label, skipped}));
                } else {
                    toast.success(undo ? t('已撤销{label}', {label}) : t('已重做{label}', {label}));
                }
            }, positions);
        }
    } finally {
        applying = false;
    }

    if (result.failed) {
        toast.warn(t('{label}：已修改 {changed} 张，{skipped} 张未修改（{failed}）', {
            label, changed: result.changed, skipped: result.skipped + result.failed, failed: error ?? ''
        }));
    } else if (!result.changed) {
        toast.info(t('{label}：无需修改', {label}));
    } else if (result.skipped) {
        toast.success(t('{label}：已修改 {changed} 张，{skipped} 张无需修改', {
            label, changed: result.changed, skipped: result.skipped
        }));
    } else {
        toast.success(t('{label}：已修改 {changed} 张', {label, changed: result.changed}));
    }
    return result;
};
