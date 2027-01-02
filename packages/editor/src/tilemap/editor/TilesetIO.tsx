import React, {useRef, useState} from 'react';
import {LuDownload} from 'react-icons/lu';
import {canEdit} from '@/collab/session';
import {download} from '@/files/download';
import {allowTakeOut, isSourceReadOnly} from '@/client/sourcePolicy';
import {t} from '@/i18n';
import {flushEditors} from '@/paint2/ui/editorSync';
import ContextMenu, {type ContextMenuItem, type ContextMenuState} from '@/ui/ContextMenu';
import {toast} from '@/ui/toast';
import {engine} from '@/vm/engine';
import {parseCostumeFile, storeAsset} from '@/vm/upload';
import {manager, type TilemapStore, type Tileset} from '../api';
import {
    decodeImageData, exportTilesetPng, parseTilesetFile, renewTilesetIds, serializeTilesets, tilesetFilename,
    verifyTilesetImages
} from '../tilesetFiles';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

const report = (fallback: string) => (error: unknown): void => {
    toast.error((error as Error)?.message || fallback);
};

export const exportTileset = (
    target: Any, store: TilemapStore, tileset: Tileset, kind: 'png' | 'json' | 'all'
): void => {
    if (!allowTakeOut()) return;
    void (async () => {
        flushEditors();
        if (kind === 'png') {
            const file = await exportTilesetPng(target, tileset);
            await download(file.blob, file.name);
            return;
        }
        const file = await serializeTilesets(target, store, kind === 'all' ? [...store.tilesets] : [tileset]);
        const name = kind === 'all' ? (target.getName?.() || target.sprite.name || t('瓦片集')) : tileset.name;
        await download(
            new Blob([JSON.stringify(file, null, 2)], {type: 'application/json'}),
            tilesetFilename(name, 'tileset.json')
        );
    })().catch(report(t('无法导出瓦片集')));
};

export const tilesetExportItems = (target: Any, store: TilemapStore, tileset: Tileset): ContextMenuItem[] => [
    {label: t('导出瓦片集图片（PNG）'), onClick: () => exportTileset(target, store, tileset, 'png')},
    {label: t('导出瓦片集及设置（JSON）'), onClick: () => exportTileset(target, store, tileset, 'json')},
    ...(store.tilesets.length > 1 ? [{
        label: t('导出全部瓦片集（JSON）'),
        onClick: () => exportTileset(target, store, tileset, 'all')
    }] : [])
];

export const TilesetExportButton: React.FC<{
    target: Any; store: TilemapStore; tileset: Tileset; labeled?: boolean;
}> = ({target, store, tileset, labeled = false}) => {
    const [menu, setMenu] = useState<ContextMenuState | null>(null);
    const button = useRef<HTMLButtonElement>(null);
    if (isSourceReadOnly()) return null;
    return (
        <>
            <button
                ref={button}
                type="button"
                className={labeled ? 'p2-text-button' : 'p2-icon'}
                title={t('导出瓦片集')}
                aria-label={t('导出瓦片集')}
                aria-haspopup="menu"
                onClick={() => {
                    const box = button.current?.getBoundingClientRect();
                    setMenu({x: box?.left ?? 0, y: box?.bottom ?? 0, items: tilesetExportItems(target, store, tileset)});
                }}
            >
                <LuDownload size={14} />
                {labeled ? t('导出瓦片集') : null}
            </button>
            {menu ? <ContextMenu menu={menu} onClose={() => setMenu(null)} /> : null}
        </>
    );
};

let serial = 0;
const newId = (): string => {
    serial++;
    return 'ts' + Date.now().toString(36) + '-' + serial.toString(36) + '-' + Math.random().toString(36).slice(2, 12);
};

const readText = (file: File): Promise<string> => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error(t('读取 {name} 失败', {name: file.name})));
    reader.readAsText(file);
});

/** 导入完整瓦片集文件：图片、切法和每块瓦片的设置一起恢复。 */
export const importTilesets = async (target: Any, file: File): Promise<Tileset[]> => {
    const parsed = parseTilesetFile(await readText(file));
    await verifyTilesetImages(parsed);
    const data = renewTilesetIds(parsed, newId);
    const checkPermission = (): void => {
        if (!canEdit('edit.sprites') || !canEdit('edit.costumes')) throw new Error(t('没有编辑权限'));
        const sprite = target.sprite;
        const all: Any[] = engine.vm.runtime.scenes?.allOriginalTargets?.() ?? engine.vm.runtime.targets;
        if (!all.some(item => item.sprite === sprite)) throw new Error(t('角色不存在'));
    };
    checkPermission();

    const tm = manager();
    let store: Any = tm.ensureStore(target);
    // 标签按名字对上：不同地图角色的标签 id 不一样
    const checkTags = (): void => {
        store = tm.ensureStore(target);
        const missing = new Set<string>();
        for (const tileset of data.tilesets) {
            for (const tag of tileset.tags) {
                if (!store.tags.some((own: Any) => own.name === tag.name.trim())) {
                    if (!store.tagNameFree(tag.name)) {
                        throw new Error(t('无法导入标签「{name}」', {name: tag.name}));
                    }
                    missing.add(tag.name.trim());
                }
            }
        }
        if (store.tags.length + missing.size > 30) {
            throw new Error(t('标签数量超过上限，无法导入瓦片集'));
        }
    };
    checkTags();

    // 先准备好全部图片，再挂到角色上
    const costumes: Any[] = [];
    for (const tileset of data.tilesets) {
        const image = decodeImageData(tileset.image);
        let costume: Any;
        if (image.format === 'svg') {
            costume = await parseCostumeFile(new File([image.bytes as BlobPart], tilesetFilename(tileset.name, 'svg'), {type: image.mime}));
        } else if (image.format === 'png' || image.format === 'jpg') {
            const storage = engine.storage;
            costume = storeAsset(storage.AssetType.ImageBitmap, image.format, image.bytes);
            costume.bitmapResolution = tileset.resolution;
            costume.rotationCenterX = 0;
            costume.rotationCenterY = 0;
        } else {
            throw new Error(t('不支持的图片格式：{p}', {p: image.mime}));
        }
        costumes.push({...costume, name: tileset.name});
    }
    checkPermission();
    checkTags();

    const made: Tileset[] = [];
    for (let i = 0; i < data.tilesets.length; i++) {
        const tileset = data.tilesets[i];
        const costume = costumes[i];
        const shown = target.currentCostume;
        await engine.vm.addCostume(costume.md5, costume, target.id);
        if (shown >= 0 && shown < target.sprite.costumes.length) target.setCostume(shown);
        checkPermission();
        store = tm.ensureStore(target);
        const mapping = new Map<string, string>();
        for (const tag of tileset.tags) {
            const name = tag.name.trim();
            const own = store.tags.find((item: Any) => item.name === name) ?? tm.addTag(target, name);
            if (own) mapping.set(tag.id, own.id);
        }
        const tiles: Any = {};
        for (const [key, tile] of Object.entries(tileset.tiles)) {
            const copy: Any = {...tile};
            if (Array.isArray(tile.tags)) {
                copy.tags = tile.tags.flatMap(id => (mapping.has(id) ? [mapping.get(id)] : []));
            }
            tiles[key] = copy;
        }
        const attached = target.sprite.costumes.find((item: Any) => item === costume || (costume.id && item.id === costume.id));
        if (!attached) throw new Error(t('无法添加瓦片集'));
        made.push(tm.addTileset(target, {
            id: tileset.id,
            name: tileset.name,
            costumeId: attached.id,
            costumeName: attached.name,
            tileWidth: tileset.tileWidth,
            tileHeight: tileset.tileHeight,
            margin: tileset.margin,
            spacing: tileset.spacing,
            smooth: tileset.smooth,
            tiles,
            terrains: tileset.terrains
        }));
    }
    return made;
};
