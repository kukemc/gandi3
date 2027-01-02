import {ARCHIVE_BYTES} from '../../../cli/lib/transfer.mjs';
import {FileError, encodeBase64} from './virtualFiles';
import {sha256} from './sha256';
import type {OperationContext} from './operation';
/** Wide VM alias matches existing adapters; no privileged runtime imports. */
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
export const PROJECT_EXPORT_MAX_BYTES = ARCHIVE_BYTES;
/** Hard cap and default for the unpacked size (project.json + all assets); callers may pass a smaller maxUncompressedBytes. */
export const PROJECT_EXPORT_MAX_UNCOMPRESSED_BYTES = 256 * 1024 * 1024;
const MAGIC = ' // _twconfig_';
/** Asset formats that are already compressed: the zip cannot make them smaller. */
const INCOMPRESSIBLE = /.(?:png|jpe?g|gif|webp|mp3|ogg|m4a|aac|woff2?)$/i;
const SAMPLE = 128;
export interface ProjectExportOptions {
    context: Pick<OperationContext, 'check' | 'signal' | 'generation'>;
    /** Required binding check supplied by transport; no arbitrary host destination. */
    assertBound(): void;
    /** Current read policy, including collaboration join rejection; not edit.project. */
    assertCanRead(): void;
    maxBytes?: number;
    maxUncompressedBytes?: number;
}
const stale = (): FileError => new FileError('E_STALE_EXPORT', 'Project content/settings/context changed during export; no output, no retry');
const cap = (value: number | undefined, maximum: number): number => {
    if (value === undefined) return maximum;
    if (!Number.isSafeInteger(value) || value < 1 || value > maximum) throw new FileError('E_EXPORT_LIMIT', 'Invalid export limit');
    return value;
};
const size = (bytes: number, maximum: number): void => {
    if (bytes > maximum) throw new FileError('E_EXPORT_SIZE', 'Export exceeds size budget', undefined, {bytes, maxBytes: maximum});
};
const optionJson = (value: Any): string => {
    if (typeof value === 'number' && !Number.isFinite(value)) return String(value);
    if (Array.isArray(value)) return `[${value.map(optionJson).join(',')}]`;
    if (value && typeof value === 'object') return `{${Object.entries(value).filter(([, v]) => v !== undefined)
        .map(([key, v]) => `${JSON.stringify(key)}:${optionJson(v)}`).join(',')}}`;
    return JSON.stringify(value);
};
const settingsOf = (vm: Any): Any => ({
    options: typeof vm.runtime.generateProjectOptions === 'function'
        ? vm.runtime.generateProjectOptions()
        : vm.runtime.generateDifferingProjectOptions(),
    framerate: vm.runtime.frameLoop.framerate, width: vm.runtime.stageWidth, height: vm.runtime.stageHeight
});
const withSettings = (json: string, settings: Any): string => {
    const project = JSON.parse(json);
    // Offline builds run at a synthetic origin. Keep only the bundled path in both SB3 registries.
    for (const kind of ['physics', 'particles', 'lighting']) {
        const id = 'gandi' + kind[0].toUpperCase() + kind.slice(1);
        const path = '/engine/gandi-' + kind + '.js';
        const local = 'https://build.gandi.invalid' + path;
        if (project.extensionURLs?.[id] === local) project.extensionURLs[id] = path;
        const entry = project.gandi?.wildExtensions?.[id];
        if (entry?.url === local) entry.url = path;
    }
    const stage = project.targets.find((target: Any) => target.isStage);
    if (!stage) throw new FileError('E_EXPORT_PROJECT', 'Serialized entry scene has no stage');
    stage.comments ??= {};
    const text = 'Configuration for https://gandi.kuke.ink/\n' +
        "You can move, resize, and minimize this comment, but don't edit it by hand. " +
        'This comment can be deleted to remove the stored settings.\n' + optionJson(settings.options) + MAGIC;
    const existing = Object.values(stage.comments).find((comment: Any) => comment.text?.includes(MAGIC)) as Any;
    if (existing) existing.text = text;
    else {
        let id = 'gandi-export-options';
        for (let n = 1; Object.prototype.hasOwnProperty.call(stage.comments, id); n++) id = `gandi-export-options-${n}`;
        stage.comments[id] = {blockId: null, x: 50, y: 50, width: 350, height: 170, minimized: false, text};
    }
    return JSON.stringify(project);
};
/*
 * Identity of an asset for the "did anything change during export" fingerprint. The file name of a content-addressed
 * asset is its md5, so name + byte length identifies the bytes; hashing every byte of every asset each time the
 * fingerprint is taken (it is taken at every check) was the dominant export cost. Assets that are not
 * content-addressed (named project files: scripts, code) are small and still hashed in full.
 */
const assetTag = (asset: Any): string => {
    const content = asset.fileContent;
    if (/^[0-9a-f]{32}\.[A-Za-z0-9]+$/.test(String(asset.fileName))) return `md5:${content.byteLength}`;
    return sha256(content);
};
const label = (value: Any): string => String(value ?? '')
    .replace(/(?:https?:|wss?:)\/\/[^\s"']+/gi, '[remote reference]')
    .slice(0, 256);
const assetName = (item: Any): string | null => {
    const name = item?.md5ext ?? item?.md5 ?? (item?.assetId && item?.dataFormat ? `${item.assetId}.${item.dataFormat}` : null);
    return typeof name === 'string' && name ? name : null;
};
const manifestOf = (project: Any, files: Map<string, number>, settings: Any) => {
    const records: Any[] = project.scenes?.length ? project.scenes : [{id: null, name: ''}];
    const entryId = project.entryScene ?? records[0]?.id;
    const scenes: Any[] = [], targets: Any[] = [];
    const opcodes = new Map<string, number>(), refs = new Set<string>();
    let targetCount = 0, spriteCount = 0, pageCount = 0, storedBlockCount = 0, primitiveInputCount = 0;
    let rigTargetCount = 0, rigObjectCount = 0;
    for (const scene of records) {
        const rows = scene.id === entryId || !project.scenes?.length ? project.targets : scene.targets;
        if (!Array.isArray(rows) || !rows.some((target: Any) => target.isStage))
            throw new FileError('E_EXPORT_PROJECT', 'Serialized scene is incomplete');
        let pages = 0;
        for (const target of rows) {
            targetCount++; if (!target.isStage) spriteCount++;
            const count = target.gandi?.codeFiles?.files?.length ?? 0;
            pages += count; pageCount += count;
            const blocks = Object.values(target.blocks ?? {}) as Any[];
            storedBlockCount += blocks.length;
            for (const block of blocks) if (block && !Array.isArray(block) && typeof block.opcode === 'string') {
                opcodes.set(block.opcode, (opcodes.get(block.opcode) ?? 0) + 1);
                for (const input of Object.values(block.inputs ?? {}) as Any[])
                    for (const value of input.slice(1)) if (Array.isArray(value)) primitiveInputCount++;
            }
            const rig = target.extensionStorage?.['gandi3.engine'];
            if (rig) {rigTargetCount++; rigObjectCount += Object.keys(rig.objects ?? {}).length;}
            for (const media of [...(target.costumes ?? []), ...(target.sounds ?? [])]) {
                const name = assetName(media); if (name) refs.add(name);
            }
            if (targets.length < SAMPLE) targets.push({id: target.id ? label(target.id) : null, name: label(target.name),
                sceneId: scene.id ? label(scene.id) : null, isStage: !!target.isStage, pageCount: count,
                storedBlockCount: blocks.length, rig: !!rig});
        }
        if (scenes.length < SAMPLE) scenes.push({id: scene.id ? label(scene.id) : null, name: label(scene.name),
            targetCount: rows.length, pageCount: pages});
    }
    const library = project.gandi?.library;
    for (const item of [...(project.gandi?.assets ?? []), ...(library?.entries ?? []), ...(project.customFonts ?? [])]) {
        const name = assetName(item); if (name) refs.add(name);
    }
    const missing = [...refs].filter(name => !files.has(name));
    const extensions = (project.extensions ?? []).map(label);
    const opcodeRows = [...opcodes].sort(([a], [b]) => a.localeCompare(b));
    let assetBytes = 0, remoteReferenceCount = 0;
    for (const [name, bytes] of files) if (name !== 'project.json') assetBytes += bytes;
    const visit = (value: Any): void => {
        if (typeof value === 'string') {
            if (/^(?:https?:|wss?:|\/\/)/i.test(value) || /\bhttps?:\/\/[^\s"']+/i.test(value)) remoteReferenceCount++;
        } else if (Array.isArray(value)) value.forEach(visit);
        else if (value && typeof value === 'object') Object.values(value).forEach(visit);
    };
    visit(project);
    return {verifiedFrom: 'sb3/project.json-and-assets' as const, verification: 'archive-structure' as const,
        sceneCount: records.length, targetCount, spriteCount, pageCount, storedBlockCount, primitiveInputCount,
        opcodeCount: opcodes.size, opcodes: opcodeRows.slice(0, SAMPLE).map(([opcode, count]) => ({opcode: label(opcode), count})),
        extensionCount: extensions.length, extensions: extensions.slice(0, SAMPLE), scenes, targets,
        rigTargetCount, rigObjectCount, libraryEntryCount: library?.entries?.length ?? 0,
        libraryFolderCount: library?.folders?.length ?? 0, assetFileCount: files.size - 1, assetBytes,
        referencedAssetCount: refs.size, missingAssetCount: missing.length, missingAssets: missing.slice(0, SAMPLE).map(label),
        remoteReferenceCount, settings: {framerate: settings.framerate, width: settings.width, height: settings.height},
        truncated: {scenes: records.length > SAMPLE, targets: targetCount > SAMPLE, opcodes: opcodes.size > SAMPLE,
            extensions: extensions.length > SAMPLE, missingAssets: missing.length > SAMPLE}};
};
/** No host destination. Transport must require binding and declare external file-write.
 * Normal save can hydrate collab assets using existing authorized storage. No code/install/config reads.
 * Cancellation abandons output; JSZip work cannot be forcibly interrupted. No retry. */
export const exportProjectSb3 = async (vm: Any, options: ProjectExportOptions) => {
    const maximum = cap(options.maxBytes, PROJECT_EXPORT_MAX_BYTES);
    const rawMaximum = cap(options.maxUncompressedBytes, PROJECT_EXPORT_MAX_UNCOMPRESSED_BYTES);
    options.context.check(); options.assertBound(); options.assertCanRead();
    if (!vm?.runtime || typeof vm.saveProjectSb3 !== 'function' || typeof vm._saveProjectZip !== 'function' ||
        typeof vm.runtime.generateDifferingProjectOptions !== 'function')
        throw new FileError('E_EXPORT_UNSUPPORTED', 'VM lacks normal project export support');
    const runtime = vm.runtime, scenes = runtime.scenes;
    const settings = settingsOf(vm);
    const liveContext = (): string => JSON.stringify([vm.editingTarget?.id, scenes?.currentId, scenes?.editingId, scenes?.entryId]);
    const originalContext = liveContext();
    let changed = false;
    const invalidate = (): void => {changed = true;};
    const events = ['PROJECT_CHANGED', 'PROJECT_LOADING', 'PROJECT_LOADED', 'PROJECT_LOAD_FAILED',
        'SCENE_WILL_SWITCH', 'SCENE_SWITCHED', 'SCENES_UPDATE', 'SCENE_STATE_UPDATE',
        'FRAMERATE_CHANGED', 'RUNTIME_OPTIONS_CHANGED', 'COMPILER_OPTIONS_CHANGED', 'INTERPOLATION_CHANGED',
        'ENHANCED_BLOCKS_CHANGED', 'TURBO_MODE_ON', 'TURBO_MODE_OFF', 'STAGE_SIZE_CHANGED'];
    let incompressibleBytes = 0;
    const fingerprint = (): string => {
        const json = vm.toJSON(), assets = vm.serializeAssets();
        let bytes = new TextEncoder().encode(json).length;
        size(bytes, rawMaximum);
        if (assets.length > 20000) throw new FileError('E_EXPORT_SIZE', 'Too many project assets');
        incompressibleBytes = 0;
        const hashes = assets.map((asset: Any) => {
            bytes += asset.fileContent.byteLength; size(bytes, rawMaximum);
            if (INCOMPRESSIBLE.test(String(asset.fileName))) incompressibleBytes += asset.fileContent.byteLength;
            return [asset.fileName, assetTag(asset)];
        });
        return sha256(JSON.stringify([json, hashes, optionJson(settingsOf(vm))]));
    };
    const initialFingerprint = fingerprint();
    // Already-compressed assets cannot shrink in the zip: if they alone exceed the output limit, fail now instead of
    // after compressing hundreds of MB.
    if (incompressibleBytes > maximum) {
        const mb = (value: number): string => (value / 1048576).toFixed(1);
        throw new FileError('E_EXPORT_SIZE', `Assets in already-compressed formats (png/jpg/gif/webp/mp3/ogg) total ${mb(incompressibleBytes)} MB, ` +
            `over the ${mb(maximum)} MB export limit, so the project cannot be exported as one SB3 here. Remove or shrink large assets first. ` +
            'Export also holds the project JSON, every asset and the zip in memory at once, and very large projects may need a longer CLI timeout (--timeout 180s).',
            undefined, {bytes: incompressibleBytes, maxBytes: maximum, compressedAssetBytes: incompressibleBytes, stage: 'preflight'});
    }
    for (const emitter of [vm, runtime]) for (const event of events) emitter.on(event, invalidate);
    const check = (full = false): void => {
        if (changed || vm.runtime !== runtime || runtime.scenes !== scenes || liveContext() !== originalContext) throw stale();
        try {options.context.check(); options.assertBound(); options.assertCanRead();}
        catch (error) {
            if (['E_PROJECT_CHANGED', 'E_CONTEXT_CHANGED', 'E_STALE_CONTEXT', 'E_BINDING_STALE'].includes((error as Any)?.code)) throw stale();
            throw error;
        }
        if (options.context.signal.aborted) throw new FileError('E_CANCELLED', 'Project export cancelled');
        if (full && fingerprint() !== initialFingerprint) throw stale();
    };
    const wait = async <T>(promise: Promise<T>): Promise<T> => {
        check(); let abort: (() => void) | undefined;
        try {
            const result = await Promise.race([promise, new Promise<never>((_resolve, reject) => {
                abort = () => {
                    try {check();} catch (error) {reject(error); return;}
                    reject(new FileError('E_CANCELLED', 'Export cancelled; unfinished zip work is discarded'));
                };
                options.context.signal.addEventListener('abort', abort, {once: true});
                if (options.context.signal.aborted) abort();
            })]);
            check(); return result;
        } catch (error) {check(); throw error;}
        finally {if (abort) options.context.signal.removeEventListener('abort', abort);}
    };
    try {
        let zipReader: Any, capturedJson = '';
        const receiver = Object.create(vm);
        receiver.toJSON = () => {
            check(true); capturedJson = withSettings(vm.toJSON(), settings);
            size(new TextEncoder().encode(capturedJson).length, rawMaximum); return capturedJson;
        };
        receiver._saveProjectZip = () => {
            check(true); const zip = vm._saveProjectZip.call(receiver); zipReader = zip; return zip;
        };
        const bytes = await wait<Uint8Array>(vm.saveProjectSb3.call(receiver, 'uint8array'));
        check(true);
        if (!(bytes instanceof Uint8Array) || !zipReader?.loadAsync || !capturedJson)
            throw new FileError('E_EXPORT_UNSUPPORTED', 'VM produced no verifiable SB3');
        size(bytes.byteLength, maximum);
        const zip = await wait<Any>(zipReader.loadAsync(bytes));
        const entries = Object.values(zip.files).filter((entry: Any) => !entry.dir) as Any[];
        if (entries.length > 20000) throw new FileError('E_EXPORT_SIZE', 'Too many archive entries');
        let total = 0;
        for (const entry of entries) {
            if (!Number.isSafeInteger(entry._data?.uncompressedSize) || entry._data.uncompressedSize < 0)
                throw new FileError('E_EXPORT_ARCHIVE', 'Archive lacks bounded entry sizes');
            total += entry._data.uncompressedSize; size(total, rawMaximum);
        }
        const jsonEntry = zip.file('project.json');
        if (!jsonEntry) throw new FileError('E_EXPORT_ARCHIVE', 'SB3 lacks project.json');
        const json = await wait<string>(jsonEntry.async('string'));
        if (json !== capturedJson) throw new FileError('E_EXPORT_ARCHIVE', 'Archive differs from serialization');
        const files = new Map<string, number>();
        for (const entry of entries) {
            const data = await wait<Uint8Array>(entry.async('uint8array'));
            if (data.byteLength !== entry._data.uncompressedSize) throw new FileError('E_EXPORT_ARCHIVE', 'Asset size mismatch');
            files.set(entry.name, data.byteLength);
        }
        check(true);
        const manifest = manifestOf(JSON.parse(json), files, settings);
        const warnings = [
            'SB3 may contain project-authored credentials, URLs and executable code. Treat as private untrusted content.',
            'Export does not run code, install/approve extensions or guarantee remote references work offline.',
            'Cancellation discards output but cannot interrupt JSZip CPU work or undo existing VM asset hydration.'
        ];
        if (manifest.remoteReferenceCount) warnings.push('Remote references preserved, not fetched or listed in metadata.');
        if (manifest.missingAssetCount) warnings.push('Some asset references lack embedded bytes; inspect missingAssets.');
        const result = {mime: 'application/x.scratch.sb3' as const, encoding: 'base64' as const,
            content: encodeBase64(bytes), bytes: bytes.byteLength, sha256: sha256(bytes), projectJsonSha256: sha256(json),
            generation: options.context.generation, manifest, warnings};
        check(true); return result;
    } finally {
        for (const emitter of [vm, runtime]) for (const event of events) emitter.off(event, invalidate);
    }
};
export type ProjectExportResult = Awaited<ReturnType<typeof exportProjectSb3>>;
export type ProjectExportManifest = ProjectExportResult['manifest'];
