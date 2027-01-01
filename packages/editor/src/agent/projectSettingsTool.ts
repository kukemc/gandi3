/**
 * get_project_settings / set_project_settings：把 `src/vm/projectSettings.ts` 那一份作品设置交给 MCP / CLI。
 *
 * 这些设置是作品的一部分（保存进舞台上的配置注释），所以写它和写文件一样：要绑定、协作中要有编辑权，
 * 并且在结果里给出改前改后，方便核对。取值范围在这里再校验一遍，浏览器侧不信任调用方只看过 schema。
 */
import {FileError} from './virtualFiles';
import type {ProjectSettings} from '@/vm/projectSettings';

export const PROJECT_SETTING_KEYS = ['framerate', 'maxClones', 'turbo', 'compiled', 'hq', 'fencing', 'interpolation',
    'enhancedBlocks', 'rendererPreference', 'stageWidth', 'stageHeight'] as const;
export type ProjectSettingKey = typeof PROJECT_SETTING_KEYS[number];
const BOOLEAN_KEYS: ProjectSettingKey[] = ['turbo', 'compiled', 'hq', 'fencing', 'interpolation', 'enhancedBlocks'];
export const MAX_FRAMERATE = 250;
export const MAX_CLONES_SETTING = 100000;
export const MAX_STAGE_SIZE = 4096;
/** 舞台尺寸不在 vm/projectSettings 那一份里（作品另存），对 CLI 来说是同一张设置表 */
export type ToolSettings = ProjectSettings & {stageWidth: number; stageHeight: number};

/** JSON 里没有 Infinity：不限克隆体写成 "unlimited"。 */
export type PortableSettings = Omit<ToolSettings, 'maxClones'> & {maxClones: number | 'unlimited'};

export const portableSettings = (settings: ToolSettings): PortableSettings => ({...settings,
    maxClones: Number.isFinite(settings.maxClones) ? settings.maxClones : 'unlimited'});

const invalid = (key: string, message: string): FileError => new FileError('E_ARGS', `${key}: ${message}`, undefined, {key});

/** 校验并换成 setProjectSetting 要的值；不认识的键、越界的值一律抛错，不静默夹紧。 */
export const parseSettingsPatch = (args: Record<string, unknown>): Partial<ToolSettings> => {
    const patch: Partial<ToolSettings> = {};
    for (const [key, value] of Object.entries(args)) {
        if (value === undefined) continue;
        if (!(PROJECT_SETTING_KEYS as readonly string[]).includes(key)) throw invalid(key, 'unknown project setting');
        if (key === 'rendererPreference') {
            if (value !== 'webgpu' && value !== 'webgl') throw invalid(key, 'must be webgpu or webgl');
            patch.rendererPreference = value;
        } else if (key === 'framerate') {
            if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > MAX_FRAMERATE)
                throw invalid(key, `must be a whole number from 0 (display refresh) to ${MAX_FRAMERATE}`);
            patch.framerate = value as number;
        } else if (key === 'maxClones') {
            if (value === 'unlimited') patch.maxClones = Infinity;
            else if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > MAX_CLONES_SETTING)
                throw invalid(key, `must be a whole number from 0 to ${MAX_CLONES_SETTING}, or "unlimited"`);
            else patch.maxClones = value as number;
        } else if (key === 'stageWidth' || key === 'stageHeight') {
            if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > MAX_STAGE_SIZE)
                throw invalid(key, `must be a whole number from 1 to ${MAX_STAGE_SIZE}`);
            patch[key] = value as number;
        } else if (BOOLEAN_KEYS.includes(key as ProjectSettingKey)) {
            if (typeof value !== 'boolean') throw invalid(key, 'must be true or false');
            (patch as Record<string, unknown>)[key] = value;
        }
    }
    if (!Object.keys(patch).length) throw new FileError('E_ARGS',
        `Pass at least one setting to change: ${PROJECT_SETTING_KEYS.join(', ')}`);
    return patch;
};

export interface SettingsIO {
    read(): ToolSettings;
    set<K extends keyof ToolSettings>(key: K, value: ToolSettings[K]): void;
}

export const getProjectSettings = (io: Pick<SettingsIO, 'read'>) => ({settings: portableSettings(io.read()),
    keys: [...PROJECT_SETTING_KEYS], note: 'framerate 0 = follow display refresh; maxClones "unlimited" = no cap'});

export const setProjectSettings = (io: SettingsIO, args: Record<string, unknown>) => {
    const patch = parseSettingsPatch(args); // validate everything before touching anything
    const before = io.read();
    for (const [key, value] of Object.entries(patch)) io.set(key as keyof ToolSettings, value as never);
    const after = io.read();
    const changed = (Object.keys(patch) as ProjectSettingKey[]).filter(key => before[key] !== after[key]);
    const notApplied = (Object.keys(patch) as ProjectSettingKey[]).filter(key => (patch[key] as unknown) !== after[key]);
    return {before: portableSettings(before), settings: portableSettings(after), changed,
        ...(notApplied.length ? {notApplied, warning: 'Some values were adjusted or refused by the engine; compare settings with the request'} : {})};
};
