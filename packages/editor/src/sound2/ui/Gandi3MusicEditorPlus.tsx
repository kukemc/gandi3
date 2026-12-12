/*
 * SPDX-License-Identifier: MIT
 * GANDI3 MUSIC EDITOR PLUS — score/arrange page replacement.
 * AUTHOR @FISHISHOUO / THANKS @Deepseek
 *
 * Mounts public/gandi3-music-editor-plus.js (window.__GMW__.UI.Workshop) and bridges it to
 * the model: projects live in Gandi JSON files, rendered WAV is uploaded as a
 * sound of the current target.
 */
import {useEffect, useRef, useState} from 'react';
import {createFile, currentFiles, readFileById, ROOT_PLACE, writeFileBytesById} from '@/files/gandiFiles';
import {assetUrl} from '@/embed/assetBase';
import {uploadSound} from '@/vm/upload';
import {toast} from '@/ui/toast';
import {t as i18nT} from '@/i18n';
import {exportRangeFor, isProjectFile, projectTitleOf, reuseProjectFile, uniqueProjectName} from './gandi3MusicEditorPlusProject';
import {loadPlusDraft, savePlusDraft, shouldSkipPlusCache} from './gandi3MusicEditorPlusDraft';

type Props = {
    targetId?: string | null;
    followMedia?: unknown;
};

type Any = Record<string, any>;
type WorkshopInstance = Any & {destroy?: () => void};

type GmwWindow = {
    __GMW__?: {
        UI?: {Workshop?: new (opts: Any) => WorkshopInstance};
        Model?: Any;
        Midi?: Any;
        Wav?: Any;
    };
};

let loading: Promise<void> | null = null;



const gmwReady = (): Promise<void> => {
    if ((window as unknown as GmwWindow).__GMW__) return Promise.resolve();
    if (loading) return loading;
    loading = new Promise<void>((resolve, reject) => {
        const script = document.createElement('script');
        script.src = assetUrl('gandi3-music-editor-plus.js');
        script.async = true;
        script.addEventListener('load', () => resolve());
        script.addEventListener('error', () => reject(new Error('gandi3-music-editor-plus.js')));
        document.head.appendChild(script);
    });
    return loading;
};

const download = (name: string, data: BlobPart, type: string) => {
    const url = URL.createObjectURL(new Blob([data], {type}));
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
};

const pickFile = (accept: string): Promise<File | null> => new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.addEventListener('change', () => resolve(input.files?.[0] ?? null));
    document.body.appendChild(input);
    input.click();
});

export default function Gandi3MusicEditorPlus({targetId}: Props) {
    const hostRef = useRef<HTMLDivElement>(null);
    const uiRef = useRef<WorkshopInstance | null>(null);
    const fileIdRef = useRef<string | null>(null);
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        let disposed = false;

        const boot = () => {
            if (disposed || !hostRef.current || uiRef.current) return;
            const gmw = (window as unknown as GmwWindow).__GMW__;
            if (!gmw || !gmw.UI || !gmw.UI.Workshop) return;
            const Model = gmw.Model!;
            const Midi = gmw.Midi!;
            const Wav = gmw.Wav!;
            const cached = loadPlusDraft(targetId);
            const initial = cached ? Model.deserialize(cached.json) : Model.applyTemplate('blank');
            const ui = new gmw.UI.Workshop({host: hostRef.current, project: initial});
            uiRef.current = ui;
            fileIdRef.current = cached?.fileId ?? null;

            const projectFiles = () => currentFiles().filter(isProjectFile);

            // 打开后记住文件 id：保存只写回这一份，绝不按名字模糊匹配别的角色/目录。

            const writeProject = () => {
                const title = ui.state.project.title || i18nT('未命名工程');
                const json = ui.exportProject();
                const opened = reuseProjectFile(currentFiles(), fileIdRef.current);
                if (opened) {
                    writeFileBytesById(opened.id, new TextEncoder().encode(json));
                    return opened.id;
                }
                const name = uniqueProjectName(title, currentFiles());
                fileIdRef.current = createFile(name, 'Json', json, ROOT_PLACE, 'json').id;
                return fileIdRef.current;
            };

            const exportRange = () => exportRangeFor(
                !!ui.state.exportRange,
                ui.state.loop,
                Model.totalBeats(ui.state.project)
            );

            const renderWav = async (fromBeat: number, toBeat: number, single?: Any) => {
                const project = single || ui.state.project;
                await ui.engine.loadSamples(project);
                const buffer = await ui.engine.render(project, {sampleRate: 44100, fromBeat, toBeat});
                const channels: Float32Array[] = [];
                for (let index = 0; index < buffer.numberOfChannels; index += 1) {
                    channels.push(buffer.getChannelData(index));
                }
                return Wav.encode(channels, buffer.sampleRate);
            };

            ui.callbacks = {
                // 插件里「新建工程」/套用模板也会走 setProject，必须同时断开旧文件绑定。
                projectReplaced: () => { fileIdRef.current = null; },
                saveProject: () => {
                    try {
                        writeProject();
                        toast.success(i18nT('工程已保存到作品文件'));
                    } catch (error) {
                        toast.warn(i18nT('保存失败：') + ((error as Error)?.message || error));
                    }
                },
                listProjects: () => projectFiles().map(file => ({
                    id: file.id,
                    name: projectTitleOf(file),
                    size: file.size || 0
                })),
                openProjectById: (id: string) => {
                    try {
                        const json = readFileById(id);
                        if (!json) { toast.warn(i18nT('找不到这个工程')); return; }
                        ui.setProject(Model.deserialize(json));
                        fileIdRef.current = id;
                        toast.success(i18nT('已打开工程'));
                    } catch (error) {
                        toast.warn(i18nT('工程文件打不开：') + ((error as Error)?.message || error));
                    }
                },
                downloadProject: () => download(
                    `${ui.state.project.title || i18nT('工程')}.gmw.json`,
                    ui.exportProject(), 'application/json'
                ),
                openProject: async () => {
                    const file = await pickFile('.json');
                    if (!file) return;
                    try {
                        ui.setProject(Model.deserialize(await file.text()));
                        fileIdRef.current = null;
                        toast.success(i18nT('已打开工程'));
                    } catch (error) {
                        toast.warn(i18nT('工程文件打不开：') + ((error as Error)?.message || error));
                    }
                },
                exportMidi: () => download(
                    `${ui.state.project.title || i18nT('工程')}.mid`,
                    Midi.write(ui.state.project), 'audio/midi'
                ),
                importMidi: async () => {
                    const file = await pickFile('.mid,.midi');
                    if (!file) return;
                    try {
                        ui.setProject(Midi.parse(new Uint8Array(await file.arrayBuffer())));
                        fileIdRef.current = null;
                        toast.success(i18nT('MIDI 已导入'));
                    } catch (error) {
                        toast.warn(i18nT('MIDI 导入失败：') + ((error as Error)?.message || error));
                    }
                },
                importMidiTracks: async () => {
                    const file = await pickFile('.mid,.midi');
                    if (!file) return;
                    try {
                        const parsed = Midi.parse(new Uint8Array(await file.arrayBuffer()));
                        parsed.tracks.forEach((item: Any) => {
                            const track = Model.addTrack(ui.state.project, {name: item.name, inst: item.inst});
                            item.notes.forEach((note: Any) => Model.addNote(track, note.pitch, note.start, note.dur, note.vel));
                            Model.sortNotes(track);
                        });
                        ui.commit();
                        ui.refreshAll();
                        toast.success(i18nT('已新建 {n} 条轨道', {n: parsed.tracks.length}));
                    } catch (error) {
                        toast.warn(i18nT('MIDI 导入失败：') + ((error as Error)?.message || error));
                    }
                },
                exportMidiTrack: (id: string) => {
                    const track = ui.state.project.tracks.find((item: Any) => item.id === id);
                    if (!track) return;
                    download(
                        `${track.name || i18nT('轨道')}.mid`,
                        Midi.write({...ui.state.project, tracks: [track]}), 'audio/midi'
                    );
                },
                exportWav: async () => {
                    if (!targetId) { toast.warn(i18nT('先选中一个角色')); return; }
                    try {
                        toast.info(i18nT('正在渲染 WAV…'));
                        const range = exportRange();
                        const bytes = await renderWav(range.from, range.to);
                        const file = new File(
                            [bytes],
                            `${ui.state.project.title || i18nT('Gandi3 音乐编辑器 Plus')}.wav`,
                            {type: 'audio/wav'}
                        );
                        await uploadSound(file, targetId);
                        toast.success(i18nT('已作为声音素材加入当前角色'));
                    } catch (error) {
                        toast.warn(i18nT('导出失败：') + ((error as Error)?.message || error));
                    }
                },
                exportStems: async () => {
                    for (const track of ui.state.project.tracks) {
                        try {
                            const project = {...ui.state.project, tracks: [track]};
                            const range = exportRange();
                            const bytes = await renderWav(range.from, range.to, project);
                            download(`${track.name || i18nT('轨道')}.wav`, bytes, 'audio/wav');
                        } catch {
                            /* 单轨失败继续下一轨 */
                        }
                    }
                }
            };
        };

        gmwReady().then(boot).catch(() => {
            if (!disposed) setFailed(true);
            if (import.meta.env.DEV) toast.warn(i18nT('音乐编辑器加载失败'));
        });

        return () => {
            disposed = true;
            if (uiRef.current) {
                if (!shouldSkipPlusCache(targetId)) {
                    try {
                        savePlusDraft(targetId, {
                            json: uiRef.current.exportProject(),
                            fileId: fileIdRef.current
                        });
                    } catch {
                        /* 卸载时存不下草稿就放弃缓存 */
                    }
                }
            }
            if (uiRef.current?.destroy) {
                try { uiRef.current.destroy(); } catch { /* 忽略 */ }
            }
            uiRef.current = null;
        };
    }, [targetId]);

    if (failed) {
        return (
            <div className="s2-empty" style={{padding: 24}}>
                <p>{i18nT('音乐编辑器加载失败，请刷新页面重试。')}</p>
                <button className="s2-btn" onClick={() => window.location.reload()}>{i18nT('重新加载')}</button>
            </div>
        );
    }

    return (
        <div
            className="gandi3-editor-plus-host"
            ref={hostRef}
            style={{position: 'absolute', inset: 0, overflow: 'hidden'}}
        />
    );
}
