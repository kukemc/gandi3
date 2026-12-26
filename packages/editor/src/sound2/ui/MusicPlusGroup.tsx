import React, {createContext, useCallback, useContext, useLayoutEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {useDock, type PanelDef} from '@/dock/DockContext';
import {findGroupOf, panelsIn} from '@/dock/model';
import {panelId} from '@/panels/registry';
import {isShown} from '@/files/followView';
import {useSettings} from '@/settings';
import {t} from '@/i18n';
import Gandi3MusicEditorPlus from './Gandi3MusicEditorPlus';
import {loadPlusDraft, newPlusDraftKey, savePlusDraft} from './gandi3MusicEditorPlusDraft';
import {parseProjectDocument} from './gandi3MusicEditorPlusProject';

type Session = {targetId: string; key: string; followMedia: boolean; name?: string};
type Part = 'piano' | 'fx' | 'project';
export type MusicWindow = Session & {
    id: string; owner: string; kind: 'song' | Part; host: HTMLElement;
    title: string; fileId: string | null; track: string | null; label: string;
};
const Open = createContext<((session: Session) => void) | null>(null);
export const useOpenMusicPlus = () => useContext(Open);

function Slot({host}: {host: HTMLElement}) {
    const slot = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        slot.current?.appendChild(host);
        return () => host.remove();
    }, [host]);
    return <div ref={slot} className="s2-plus-workshop is-active" />;
}

export const musicPanel = (w: MusicWindow): PanelDef => ({
    id: w.id, keepMounted: true,
    title: `${w.kind === 'song' ? t('音乐编辑器Plus') : w.kind === 'project' ? t('项目') : w.kind === 'piano' ? t('钢琴') : `FX · ${w.label}`}（${w.title}）`,
    render: () => <Slot host={w.host} />
});

function makeWindow(s: Session, kind: MusicWindow['kind'], track: string | null): MusicWindow {
    const host = document.createElement('div');
    host.className = 's2 s2-shell';
    host.style.height = '100%';
    const token = encodeURIComponent(s.key);
    const owner = panelId('musicPlus', s.targetId, token);
    const id = kind === 'song' ? owner : panelId('musicPlus', s.targetId, `${token}:${kind}:${encodeURIComponent(track ?? '')}`);
    return {...s, host, id, owner, kind, track, title: s.name || t('未命名工程'), label: '', fileId: null};
}

type Props = {windows: MusicWindow[]; setWindows: React.Dispatch<React.SetStateAction<MusicWindow[]>>};
type UI = Record<string, any>;
function Tool({ui, part}: {ui: UI; part: MusicWindow}) {
    useLayoutEffect(() => ui.attachPart(part.host, part.kind, part.track), [ui, part.host, part.kind, part.track]);
    return null;
}

export function MusicPlusGroup({children, windows, setWindows}: Props & {children: React.ReactNode}) {
    const dock = useDock();
    const {musicPlusMode} = useSettings();
    const multi = musicPlusMode === 'floating';
    const [editors, setEditors] = useState(new Map<string, UI>());
    const current = useRef({dock, windows, multi});
    current.current = {dock, windows, multi};
    const show = useCallback((w: MusicWindow) => {
        const {dock, windows, multi} = current.current;
        if (dock.followLocked) return;
        if (panelsIn(dock.layout).includes(w.id)) {
            dock.activate(w.id);
            const win = dock.layout.floating.find(x => x.panels.includes(w.id));
            if (win) dock.raiseFloating(win.id);
            return;
        }
        setWindows(old => old.some(x => x.id === w.id) ? old : [...old, w]);
        const sounds = panelId('sounds', w.followMedia ? null : w.targetId);
        if (multi && w.kind === 'song' && !dock.locked) {
            const peer = windows.find(other => other.kind === 'song' && findGroupOf(dock.layout.root, other.id));
            if (peer) dock.openBeside(w.id, peer.id, {adjacent: false});
            else dock.open(w.id);
            return;
        }
        if (w.kind === 'song') {
            dock.openBeside(w.id, findGroupOf(dock.layout.root, sounds) ? sounds : panelId('blocks'), {adjacent: true, fresh: true});
            return;
        }
        const offset = (windows.length % 6) * 24;
        const width = Math.min(w.kind === 'project' ? 380 : w.kind === 'fx' ? 360 : 1040, Math.max(1, window.innerWidth - 24));
        const height = Math.min(w.kind === 'piano' ? 248 : 680, Math.max(1, window.innerHeight - 100));
        dock.openAt(w.id, {x: Math.max(12, window.innerWidth - width - 24 - offset), y: 64 + offset, width, height});
    }, [setWindows]);
    const open = useCallback((s: Session) => {
        const fileId = loadPlusDraft(s.key)?.fileId ?? null;
        const existing = current.current.windows.find(w => w.kind === 'song' && (w.key === s.key || (fileId && w.fileId === fileId)));
        show(existing ?? {...makeWindow(s, 'song', null), fileId});
    }, [show]);
    const placed = new Set(panelsIn(dock.layout));
    const songs = windows.filter(w => w.kind === 'song' && placed.has(w.id));
    const tools = windows.filter(w => w.kind !== 'song' && placed.has(w.id) && placed.has(w.owner) && multi);
    useLayoutEffect(() => {
        if (dock.followLocked) return;
        const keep = new Set([...songs, ...tools].map(w => w.id));
        for (const w of windows) if (!keep.has(w.id) && placed.has(w.id)) dock.close(w.id);
        if (keep.size !== windows.length) setWindows(old => old.filter(w => keep.has(w.id) || !windows.includes(w)));
    }, [dock, windows, multi, setWindows]);
    const connect = (song: MusicWindow, ui: UI | null) => {
        setEditors(old => {
            const next = new Map(old);
            if (ui) next.set(song.id, ui); else next.delete(song.id);
            return next;
        });
        if (!ui) return;
        ui.callbacks.titleChanged = (title: string) => {
            const name = (!title?.trim() || title === t('未命名工程')) ? (song.name || t('未命名工程')) : title.trim();
            setWindows(old => old.some(w => w.owner === song.id && w.title !== name) ?
                old.map(w => w.owner === song.id ? {...w, title: name} : w) : old);
        };
        ui.callbacks.titleChanged(ui.state.project.title);
        ui.callbacks.closeFx = (track: string) => {
            const {windows, dock} = current.current;
            windows.filter(w => w.owner === song.id && w.kind === 'fx' && w.track === track).forEach(w => dock.close(w.id));
        };
    };
    useLayoutEffect(() => {
        for (const song of songs) {
            const ui = editors.get(song.id);
            if (!ui) continue;
            if (!multi || dock.followLocked) {
                delete ui.callbacks.openPart;
                continue;
            }
            if (ui.drawers.fx) ui.closeDrawers();
            ui.callbacks.openPart = (kind: Part, track: string | null) => {
                const label = ui.state.project.tracks.find((x: {id: string}) => x.id === track)?.name ?? 'MASTER';
                show({...makeWindow(song, kind, track), title: song.title, label});
            };
            if (ui.drawers.project && !ui.projectRoot) ui.openDrawerContent('project');
        }
    }, [windows, editors, multi, dock.followLocked, show]);
    return <Open.Provider value={dock.followLocked ? null : open}>
        {children}
        {songs.map(song => createPortal(<Gandi3MusicEditorPlus targetId={song.targetId} sessionKey={song.key}
            active={[song, ...tools.filter(w => w.owner === song.id)].some(w => isShown(dock.layout, w.id) || dock.layout.maximised === w.id)}
            connect={ui => connect(song, ui)}
            bindFile={fileId => setWindows(old => old.map(w => w.id === song.id ? {...w, fileId} : w))}
            openSong={(id, json, name) => {
                const existing = current.current.windows.find(w => w.kind === 'song' && w.fileId === id);
                if (existing) show(existing);
                else {
                    const {samples, project} = parseProjectDocument(json);
                    const key = newPlusDraftKey(song.targetId);
                    savePlusDraft(key, {json: JSON.stringify(project), samples, fileId: id});
                    open({targetId: song.targetId, followMedia: song.followMedia, key, name});
                }
                return true;
            }} />, song.host, song.id))}
        {tools.map(part => {
            const ui = editors.get(part.owner);
            return ui && <Tool key={part.id} ui={ui} part={part} />;
        })}
    </Open.Provider>;
}
