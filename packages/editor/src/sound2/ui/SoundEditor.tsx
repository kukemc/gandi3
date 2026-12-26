/*
 * sound2 的外壳。
 *
 * 版式在 ../UI-SPEC.md，骨架在 css/layout.css：**画布满铺做底，浮岛在上面**。
 * 第一版是"三栏贴边"，结果是四行工具栏 + 一张浮在空白里的卡片 + 右栏四块面板
 * 堆到文字截断，被否掉了。这一版的规矩是**靠少露而不是靠塞紧**：
 *
 *   - 工具条、形态切换、声音列表、视图切换都是浮在画布上的岛
 *   - 右栏**默认收起**成一条图标带，点开才滑出，**同时只开一个页签**
 *     （`previewAllOff` 是全局的，和弦页和键盘页并存时一个卸载会掐掉另一个的音）
 *   - 每个可见区域都有空状态，不允许出现一整块什么都没有的黑
 *
 * 这个文件不画内容，只做三件事：把资源读成文档、接线、把文档写回资源。
 * 跨模块的坑记在 ../INTEGRATION.md。
 */

import React, {
    useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore
} from 'react';
import {toast} from '@/ui/toast';
import {useAudioSource, audioSource, clearMediaSource, registerMediaLeaveGuard, registerMediaDirty,
    useMediaExternalRevision, clearMediaExternalRevision, mediaExternalRevision,
    useAudioMode, setAudioMode, registerAudioModeGuard} from '@/files/mediaOpen';
import AudioFilePreview from './AudioFilePreview';
import {getFileById, readFileBytes, writeFileBytesById} from '@/files/gandiFiles';
import {decodeAudioFile, saveAudioAsWav, saveAudioMp3, saveAudioWav, saveMidiAsCopy} from '@/files/audioFiles';
import {askChoice} from '@/ui/askChoice';
import {midiLosses} from '@/files/midiLoss';
import {
    currentAsset, onCurrentAssetChanged, onOpenSoundRequest, setCurrentAsset, takeOpenSoundRequest,
    type OpenSoundRequest
} from '@/files/currentAsset';
import {useSounds} from '@/vm/useAssets';

import type {
    Beats, Clip, DenoiseSettings, Effect, Envelope, Instrument, KeyChange, Midi, Note, Score,
    Seconds, SoundDoc, SampleDoc, SpectralOp, SpectralRegion, StftParams, Track,
    TransportState
} from '../model/types';
import {beatsPerBar, meterAt} from '../model/time';
import {clampRange, docLength, renderClipsSync} from '../model/clip';
import {fitSampleViewport} from '../model/sampleViewport';
import {
    addSpectralCommand, bakeCommand, createHistory, cutCommand, copyPiece,
    effectCommand, effectName, fadeRangeCommand, isSampleDoc, normalizeCommand,
    pasteCommand, pasteMixCommand,
    reverseCommand, sampleDocFromBuffer, setClipGainCommand, setEffectsCommand,
    setEnvelopeCommand, setFadeCommand, silenceCommand, trimCommand, type History
} from '../model/doc';
import {
    MIN_NOTE_LENGTH, addAudioRegion, addNotes, emptyScore, findRegion, hasPatch, setRegionNotes,
    soloScore, updateTrack
} from '../model/score';
import {createRecorder} from '../model/record';
import type {Recorder} from '../model/record';
import {keyAt} from '../model/scale';
import {materialize} from '../audio/instrumentLibrary';
import InstrumentMaker from './InstrumentMaker';

import {encodeWav, readChunks} from '../io/wav';
import {parseMidiWithReport} from '../io/midiIn';
import {writeMidi} from '../io/midiOut';
import {
    addSound, bufferBySoundId, forkSound, lastSound, libraryInfo, onSoundsChanged,
    placeholderAudio, soundAssetId, soundBuffer, soundBytes, soundIdOf, soundItemId,
    soundLibraryId, storeSound, targetName
} from '../io/vmBridge';
import {presetShare} from '@/library/session';
import {forkUsage, useInTarget} from '@/library/library';
import LibraryPick from '@/library/PickDialog';
import ChoiceDialog from '@/ui/ChoiceDialog';
import {getScenesSnapshot} from '@/scenes/useScenes';
import {applySpectral, denoise as runDenoise, removeHum} from '../workers/spectralClient';
import {
    createTransport, previewAllOff, previewNote, previewNoteOff, previewNoteOn, type Transport
} from '../audio/transport';
import {disposePlayers, setSampleTarget} from '../audio/graph';
import {ctx} from '../audio/context';
import {renderClips, renderScore} from '../audio/render';
import {BUILTIN} from '../audio/instruments';
import {gmName, loadSoundfont, soundfontState, subscribeSoundfont} from '../audio/soundfont';
import {DEFAULT_SAMPLER, DEFAULT_SYNTH} from '../model/presets';

import {parseSoundFile, uploadSound} from '@/vm/upload';
import {
    addSoundInto, copyAssetTo, deleteAsset, deleteAssetFolder, duplicateAsset,
    listAssetFolders, listAssets, moveAsset, onAssetFoldersChanged,
    renameAsset
} from '@/files/assets';
import {createFolder, joinPath, moveFolder, parentOf, renameFolder, SEP as FOLDER_SEP} from '@/vm/tree';
import LibraryPicker from '@/libraries/LibraryPicker';
import SoundfontDialog from './SoundfontDialog';
import {addSoundFromLibrary, SOUNDS, type LibraryItem} from '@/libraries';
import RecordModal from '@/sound/RecordModal';

import SoundList, {type SoundListItem} from './SoundList';
import Gandi3MusicEditorPlus from './Gandi3MusicEditorPlus';
import {useOpenMusicPlus} from './MusicPlusGroup';
import {bindPlusDraftToSound, newPlusDraftKey, plusSoundSessionKey} from './gandi3MusicEditorPlusDraft';
import {listPlaceOf, setListPlace} from './listPlace';
import {setSoundClipboard, soundClipboard} from '../clipboard';
import TransportBar, {type EditorShape} from './Transport';
import {setFollowing, useFollowing} from './follow';
import Inspector, {type InspectorTarget} from './Inspector';
import WaveView, {type FrameRange, type WaveAction, type WaveMarker} from './WaveView';
import SpectrogramView from './SpectrogramView';
import SpectralTools, {type SpectralTool} from './SpectralTools';
import PianoRoll, {type ScaleFollow} from './PianoRoll';
import ArrangeView from './ArrangeView';
import SynthPanel from './SynthPanel';
import SamplerPanel, {type SoundRef} from './SamplerPanel';
import ChordPanel from './ChordPanel';
import Keyboard from './Keyboard';
import {Btn, Empty, HScroll, Hint, Row, Select} from './bits';
import {Icon, type IconName} from './icons';
import './css/tokens.css';
import './css/motion.css';
import './css/layout.css';
import {t as i18nT, tm} from '@/i18n';
import {canEdit, collabSync, inCollab} from '@/collab/session';
import {MediaSession, openScore} from '@/collab/sync/media';
import {registerEditorPage, reportEditorPage} from '@/collab/where';
import {allowTakeOut} from '@/client/sourcePolicy';

/** 右栏的三个页签。同时只开一个 —— 见文件头。 */
type RailPage = 'props' | 'chord' | 'keys';

/**
 * 「没有包络」的那一份。
 *
 * 模块级的常量，不是每次渲染现写一个字面量：`WaveView` 拿它当依赖，换一个新
 * 对象就等于说"包络变了"，整条波形要重画一遍。
 */
const EMPTY_ENVELOPE: Envelope = {points: []};

/**
 * 自动保存的防抖时长。
 *
 * 2.5 秒：一次拖动、一串连点算一次保存。再短会在连着画音符时反复触发离线渲染，
 * 再长则"改完随手关掉"来不及存 —— 而那正是自动保存要挡的那件事。
 */
const AUTOSAVE_MS = 2500;

/**
 * 编辑器里现在打开的是哪条声音。
 *
 * 记 `sound.id`（`id`）不记序号：资源面板可以在别的面板里删掉前面一条，序号一挪，
 * 自动保存就写到别人头上。`soundId` 是 soundBank 里的播放器 id，读 buffer 用。
 *
 * `share` 是「这段声音被好几处共用时，改动怎么落」：`'all'` 全部更新，`'fork'`
 * 只改这个角色，`null` 还没问。从资源面板「在声音编辑器中打开」进来的预置成
 * `'all'`（`library/session` 的 `presetShare`）。
 */
interface LoadedSound {
    targetId: string;
    id: string;
    soundId: string | null;
    share: 'all' | 'fork' | null;
}

/** 三选一对话框要说的话。 */
interface ShareChoice {
    /** 别处还有几处在用。 */
    others: number;
    entry: string;
    shown: string[];
}

/**
 * 试听乐器的备选项。
 *
 * 不摆全部 128 个：这一栏是用来**比音色库**的，摆一屏下拉反而挑不动。选的这
 * 几个覆盖了最能听出音色库差别的几类 —— 钢琴听衰减、弦乐听起音、失真吉他听
 * 泛音、鼓组听瞬态。
 */
const AUDITION_INSTRUMENTS: {value: number; label: string}[] = [
    {value: -1, label: tm('当前轨道')},
    {value: 0, label: tm('大钢琴')},
    {value: 24, label: tm('尼龙弦吉他')},
    {value: 30, label: tm('失真电吉他')},
    {value: 33, label: tm('指弹电贝斯')},
    {value: 40, label: tm('小提琴')},
    {value: 48, label: tm('弦乐合奏')},
    {value: 56, label: tm('小号')},
    {value: 73, label: tm('长笛')}
];

/**
 * 存回声音时用什么规格渲染。
 *
 * 上一版是 **22050 Hz 单声道** —— 那是一道 11 kHz 的硬低通，钢琴的击弦颗粒、
 * 镲片的空气感、弦乐的擦弦声全在那条线以上。用户说"音色不干净"，一大半是这里
 * 切掉的：编辑器里试听走的是 AudioContext 的原生采样率（一般 48 kHz），**存下去
 * 之后再听就闷了一档**，而两者听起来不一样这件事本身最难查。
 *
 * 44100 立体声是标准做法，也和声像、立体声效果对得上（单声道会把它们白白算掉）。
 * 代价是资源大四倍：十秒的曲子从 440 KB 变成 1.7 MB。对一个音乐编辑器来说这个
 * 交换是划算的 —— 存下来的东西就是你听到的东西。
 */
const EXPORT_RATE = 44100;
const EXPORT_CHANNELS = 2;


/**
 * 两条声道一模一样的立体声，折成单声道**只是为了画**。
 *
 * 乐曲一律渲染成立体声（EXPORT_CHANNELS = 2），而绝大多数曲子的轨道都摆在正
 * 中间 —— 左右两条采样逐位相同。波形视图按声道数分道画，于是屏幕上出现上下
 * 两条一模一样的波形，用户问的就是这个"为什么有两个"。
 *
 * 只影响显示：真正的资源、播放和导出仍然是立体声，一个采样都没动。
 *
 * 逐位比较，不抽样：抽样会把"只有一小段有声像差别"的曲子误判成单声道，而那
 * 一小段正是唯一值得看两条道的地方。九百万个 float 比一遍是十毫秒级，而且
 * 结果被 `renderedCache` 按 buffer 缓存住，一条声音只算一次。
 */
const collapseIdentical = (buffer: AudioBuffer): AudioBuffer => {
    if (buffer.numberOfChannels < 2) {
        return buffer;
    }
    const first = buffer.getChannelData(0);
    for (let c = 1; c < buffer.numberOfChannels; c++) {
        const other = buffer.getChannelData(c);
        for (let i = 0; i < first.length; i++) {
            // 留一点容差：浮点混音出来的两条道可能差在最后一位上，那不是立体声。
            if (Math.abs(first[i] - other[i]) > 1e-4) {
                return buffer;
            }
        }
    }
    const mono = new AudioBuffer({
        length: buffer.length,
        numberOfChannels: 1,
        sampleRate: buffer.sampleRate
    });
    mono.getChannelData(0).set(first);
    return mono;
};

/**
 * 一个声音是什么。
 *
 * 这是这个编辑器的**主概念**，不是一个视图开关：一段采样能剪、能看频谱；
 * 一首乐曲能编谱。切错了只会看到"这不是那个"的空状态 —— 第一版把它做成了
 * 四个常驻按钮，于是四分之三的时候都在给人看空状态。
 */
type SoundKind = 'sample' | 'score' | 'instrument';

const KIND_ICON: Record<SoundKind, IconName> = {
    sample: 'wave',
    score: 'notes',
    instrument: 'knob'
};

type ShapeTab = {value: EditorShape; icon: IconName; label: string};

/** 音色那一页。乐曲里它是长出来的（见 `shapes`），音色文档里它就是全部。 */
const INSTRUMENT_SHAPE: ShapeTab = {value: 'instrument', icon: 'knob', label: tm('音色')};

/** 每种声音能用哪几种形态。切换器只画得出来的这几个。 */
const SHAPES_FOR: Record<SoundKind, ShapeTab[]> = {
    sample: [
        {value: 'wave', icon: 'wave', label: tm('波形')},
        {value: 'spectrum', icon: 'spectrum', label: tm('频谱')}
    ],
    score: [
        {value: 'score', icon: 'notes', label: tm('编曲')},
        {value: 'wave', icon: 'wave', label: tm('波形')},
        {value: 'spectrum', icon: 'spectrum', label: tm('频谱')}
    ],
    instrument: [INSTRUMENT_SHAPE]
};

const RAIL: {value: RailPage; icon: IconName; label: string}[] = [
    {value: 'props', icon: 'settings', label: tm('属性')},
    {value: 'chord', icon: 'chord', label: tm('和弦')},
    {value: 'keys', icon: 'keyboard', label: tm('键盘')}
];

/* ======================================================================
 * 资源 ↔ 文档
 * ==================================================================== */

/**
 * 这条声音是采样、乐曲还是音色。
 *
 * 判据就是 WAV 里有没有我们那两个私有 chunk（设计文档 D2）。**只扫四字节标记，
 * 不解压** —— 列表上二十条声音每条都解一遍 gzip 是没必要的，标记本身就够分类。
 *
 * 扫的是整段字节：chunk 追加在 `data` 后面，在文件末尾。一条十秒的 WAV 是
 * 440KB，扫一遍不到一毫秒，而且结果按资源缓存。
 */
/**
 * 已经认过的声音，按 VM 的 soundId 记着。
 *
 * `useSounds` 在**每一个 `targetsUpdate` 事件**都会造一个新数组（它内部是
 * `setItems(target.getSounds().map(...))`），于是任何挂在 `sounds` 上的 memo
 * 都会跟着重算。不缓存的话，一条 204 秒的 WAV 是 36 MB，每次 VM 一动就要倒着
 * 扫一遍 —— 这是用户说"卡得要死"的一部分。
 *
 * soundId 是资源的身份，改了声音就是新的 id，所以这份缓存不会给出陈旧答案。
 */
const kindCache = new Map<string, SoundKind>();

const kindOfBytes = (bytes: Uint8Array | null): SoundKind => {
    if (!bytes || bytes.length < 12) {
        return 'sample';
    }
    /* 'gsco' / 'gins' 的字节。倒着扫，chunk 在末尾。 */
    for (let i = bytes.length - 4; i >= 12; i--) {
        if (bytes[i] === 0x67 && bytes[i + 1] === 0x73 &&
            bytes[i + 2] === 0x63 && bytes[i + 3] === 0x6f) {
            return 'score';
        }
        if (bytes[i] === 0x67 && bytes[i + 1] === 0x69 &&
            bytes[i + 2] === 0x6e && bytes[i + 3] === 0x73) {
            return 'instrument';
        }
    }
    return 'sample';
};

/**
 * 把一个声音资源读成文档。
 *
 * 三种形态都可能藏在同一个 WAV 里（设计文档 D2）：有 `gsco` 就是乐曲，有
 * `gins` 就是音色，都没有就是普通采样。读 chunk 要解压所以是异步的。
 */
const loadDoc = async (targetId: string, index: number): Promise<SoundDoc | null> => {
    const buffer = soundBuffer(targetId, index);
    if (!buffer) {
        return null;
    }
    const bytes = soundBytes(targetId, index);
    const chunks = bytes ? await readChunks(bytes) : {};

    if (chunks.gsco) {
        return {kind: 'score', score: chunks.gsco};
    }
    if (chunks.ginst) {
        return {kind: 'instrument', instrument: chunks.ginst, name: ''};
    }

    const doc = sampleDocFromBuffer(buffer);
    /*
     * `gclp` 里的剪辑链存的是没有 source 的描述符 —— 采样本身在 data chunk 里，
     * 而 data 是**渲染好的结果**，不是原始的那几段。所以剪辑链没法逐段还原，
     * 只把频谱流水账和效果链带回来。
     */
    if (chunks.gclp) {
        return {...doc, spectral: chunks.gclp.spectral, effects: chunks.gclp.effects};
    }
    return doc;
};

/* ======================================================================
 * 外壳
 * ==================================================================== */

const SoundEditor: React.FC<{targetId: string | null; followMedia?: boolean}> = ({targetId, followMedia = false}) => {
    const globalAudioSource = useAudioSource();
    const fileSource = followMedia ? globalAudioSource : null;
    const externalRevision = useMediaExternalRevision('audio');
    const midiWarnings = useRef<string[]>([]);
    const sourceRef = useRef(fileSource);
    sourceRef.current = fileSource;
    const file = fileSource ? getFileById(fileSource.id) : null;
    // A missing/deleted file must stay in file error mode, never fall back to role sounds.
    const fileMode = !!fileSource;
    const audioMode = useAudioMode();
    const filePreview = fileMode && audioMode === 'preview' &&
        file?.dataFormat.toLowerCase() !== 'mid' && file?.dataFormat.toLowerCase() !== 'midi';
    const fileSaveBusy = useRef(false);
    const filePristine = useRef<SoundDoc | null>(null);
    const [fileProblem, setFileProblem] = useState<string | null>(null);
    const [fileSaving, setFileSaving] = useState(false);
    const sounds = useSounds(targetId);
    const selected = useSyncExternalStore(onCurrentAssetChanged, () =>
        (targetId ? currentAsset(targetId, 'sound') : 0));

    const [shape, setShape] = useState<EditorShape>('wave');
    const [plusSession, setPlusSession] = useState<{targetId: string; key: string} | null>(null);
    const plusDraftKey = useRef<string | null>(null);
    const selectedSoundItemId = targetId && !fileMode ? soundItemId(targetId, selected) : null;
    /* 走带条上那个跟随键要画出开没开；真正读这个值的是编曲台和卷帘。 */
    const follow = useFollowing();
    const [history, setHistory] = useState<History | null>(null);
    const [busy, setBusy] = useState(false);
    const [progress, setProgressState] = useState<{label: string; value: number} | null>(null);
    /**
     * 这条声音的资源换过几次。
     *
     * 存回、渲染都会把 VM 里那条声音换成一个新的 asset，可**乐谱本身没变** ——
     * 光靠"乐谱变了没有"是察觉不到的。所有读 `soundBuffer()` 的 memo 都要把它
     * 挂进依赖，否则渲染完之后波形和频谱还停在渲染前那一帧占位上。
     */
    const [assetSeq, setAssetSeq] = useState(0);
    /** 右栏：null = 收起。 */
    const [rail, setRail] = useState<RailPage | null>(null);
    /** 文档现在是哪条声音，见 LoadedSound。草稿（新建乐曲 / 音色）是 null。 */
    const loadedSound = useRef<LoadedSound | null>(null);
    /** 三选一开着没有；开着的时候 flush 直接回头，改动留在文档里等答案。 */
    const choiceOpen = useRef(false);
    /** 答完之后要做的那件事：被拦下的那次保存 / 渲染。 */
    const afterChoice = useRef<(() => void) | null>(null);
    const [choice, setChoice] = useState<ShareChoice | null>(null);
    /**
     * 正在往 VM 写。
     *
     * `updateSoundBufferById` 在调用内就同步发 `SOUNDS_CHANGED`，也就是在我们自己
     * 的存回栈里；订阅那边靠这个认出「这一下是我写的」，不然每次存回都会把文档
     * 重读一遍，撤销栈和选区全丢。
     */
    const writing = useRef(false);
    /** 上一次存回之后这条声音的 assetId；事件报的和它一样就不是别人改的。 */
    const lastWritten = useRef<string | null>(null);
    /**
     * 草稿刚落地成的那一条（`targetId:下标`）。
     *
     * 草稿第一次自动保存时 `addSound` 让列表长度和选中项都变了，下面的载入效果会把它当成
     * 「换了一条声音」：重读文档、清掉撤销栈和选区、`setOpenRegionId(null)` 把钢琴卷帘关掉 ——
     * 用户在轨道里点了几个音符，两三秒后被踢回编曲台。这条声音就是我们手上这份文档，不必重读。
     */
    const promoted = useRef<string | null>(null);
    /**
     * 草稿正在落地（addSound 还没回来）：先挂上这个，载入效果一律跳过。
     *
     * 不能等 addSound 回来再 markPromoted：列表一变，载入效果可能抢在那之前先跑。角色里本来就有
     * 声音时，那一刻选中项还停在旧的那条，于是把**别的声音**读进来、卷帘被关掉（#177 第一次只修了
     * 一半，漏的就是这个时间差：本来没有声音的角色上抢跑读到的恰好是新的这条，看不出来）。
     */
    const PROMOTING = '\u0000promoting';
    const markPromoted = useCallback((tid: string, index: number): void => {
        const key = `${tid}:${index}`;
        promoted.current = key;
        // 之后的自动保存要覆盖这一条，不能再当草稿新增一条；载入效果被跳过，所以这里先登记
        const id = soundItemId(tid, index);
        loadedSound.current = id ? {targetId: tid, id, soundId: soundIdOf(tid, index), share: null} : null;
        lastWritten.current = id ? soundAssetId(tid, id) : null;
        // 万一那一次载入没来（选中项没变），别让标记一直挂着
        window.setTimeout(() => {
            if (promoted.current === key) {
                promoted.current = null;
            }
        }, 2000);
    }, []);
    /** 别处改了这条声音（资源库替换、传播）而文档是干净的：重读一次。 */
    const [reloadTick, setReloadTick] = useState(0);

    /* 波形/频谱形态。视口两边共用，切形态时不会跳。 */
    const [view, setView] = useState<FrameRange>({from: 0, to: 1});
    const [selection, setSelection] = useState<FrameRange | null>(null);
    const [markers, setMarkers] = useState<WaveMarker[]>([]);
    const clipboard = useRef<SampleDoc | null>(null);

    const [tool, setTool] = useState<SpectralTool>('rect');
    const [region, setRegion] = useState<SpectralRegion | null>(null);
    const [feather, setFeather] = useState(3);
    const [stftSize, setStftSize] = useState<StftParams['size']>(2048);

    /* 添加声音的六条路：资源库、Scratch 素材库、上传、录音、新建乐曲、导入 MIDI。 */
    const [picking, setPicking] = useState(false);
    /** 从**这个作品的**资源库里挑一条（`picking` 是 Scratch 官方素材库，两码事）。 */
    const [pickingLibrary, setPickingLibrary] = useState(false);
    /** 刚从资源库加进来的那一条，递给列表让它选中。 */
    const [justAdded, setJustAdded] = useState<{index: number} | null>(null);
    const [recording, setRecording] = useState(false);
    const filePick = useRef<HTMLInputElement>(null);
    const midiPick = useRef<HTMLInputElement>(null);

    /* 编曲形态。 */
    const [trackId, setTrackId] = useState<string | null>(null);
    /**
     * 打开着的片段。`null` = 停在编曲台。
     *
     * 这是编曲形态的两级：编曲台看整首曲子的排布，进一个片段才编音符。片段编辑器
     * 不是第四种形态 —— 它没有自己的切换按钮，只能从编曲台双击一块片段进去。
     */
    /**
     * 在不在编辑器里。`false` = 停在声音列表那一页。
     *
     * 这是整个面板的**第一级**：列表像原版 Scratch 一样列出这个角色的所有声音，
     * 点一条才进对应的编辑器（乐曲进编曲台、采样进波形），随时能返回。
     * 上一版把列表做成编辑器里的一根侧栏，于是"资源管理"和"编辑内容"两件事
     * 挤在同一屏里，谁也不像谁。
     */
    const [inEditor, setInEditor] = useState(false);
    /**
     * 这一次换页是"往回退"吗。
     *
     * 只影响入场动画从哪一侧进来 —— 进去是从右边、回来是从左边。方向感就是
     * 用户之前说的那个"像瞬间跳到另一个维度"的解药：没有方向的切换等于闪现。
     */
    const [navBack, setNavBack] = useState(false);
    /**
     * 这个面板挂上来之后，**在它里面**换过层没有。
     *
     * 列表 ↔ 编辑器之间的换层是这个面板自己的事，该有方向感，`s2-page-in` 留着。
     * 可"面板第一次画出来"不是换层 —— 那是用户点了上面那排页签，从造型/工作区
     * 切到了声音。那一次的入场归 dock 统一管（`.dock-body` 的 `dock-body-in`），
     * 这里再叠一层 260ms、带 `scale(0.985)` 的整页动画，看着就是"一扇窗弹出来"，
     * 而且和另外三个页签完全不是一回事。
     *
     * 用 ref 不用 state：它只在换层的那几个入口里翻成 true，而那几个入口同时会
     * 换掉页面的 key（list / editor），元素本来就要重建，动画照样从头播。中途的
     * 普通重渲染碰不到它，也就不会在原地突然补一个入场动画。
     */
    const navigated = useRef(false);
    const [openRegionId, setOpenRegionId] = useState<string | null>(null);
    /**
     * 走带条上那条槽位的 DOM 节点，视图把自己的工具 portal 进去。
     *
     * 存成 state 而不是 ref：ref 挂上去不会触发重渲染，第一帧 `toolsHost` 还是
     * null，卷帘就会把工具画在画布上，等下一次重渲染才跳进走带条 —— 界面会闪。
     */
    const [toolHost, setToolHost] = useState<HTMLDivElement | null>(null);
    const [picked, setPicked] = useState<Set<string>>(() => new Set());
    const [grid, setGrid] = useState(0.25);
    const [scaleFollow, setScaleFollow] = useState<ScaleFollow>('on');
    const [backgroundId, setBackgroundId] = useState<string | null>(null);

    /**
     * 当前文档是不是「新建乐曲」造出来的草稿。
     *
     * 草稿没有对应的资源，所以既不能被资源列表的变化清掉，存回时也要新增一条
     * 而不是覆盖第 `selected` 条。
     */
    const draft = useRef(false);
    /** 导入 MIDI 时那个文件叫什么。导出时拿它当默认文件名。 */
    const draftName = useRef('');
    /**
     * 草稿要落进哪个文件夹，新建的那一刻定下来。
     *
     * 第一次自动保存要等 2.5 秒，这期间人可能已经回到列表、去了别的文件夹，
     * 到存的时候才看列表停在哪，曲子就跟着人跑了。
     */
    const draftFolder = useRef('');

    const transport = useRef<Transport | null>(null);
    /**
     * 走带状态里**低频的那几项**：在放没在放、多长、循环、节拍器。
     *
     * `position` 存在这里，但**播放时不更新**。走带每帧 `emit` 一次，照单全收
     * 就是整棵树每秒重渲染 60 次 —— 实测播放 5 秒 305 次 commit、React 自己
     * 358 ms、主线程忙 1.5 s，全用在移动一条 1 像素的竖线上。播放头改走
     * `ui/playhead.ts`：谁画谁自己订阅。
     *
     * 停着的时候位置还是收的（seek、stop 都要落到读数和波形上），那是几百
     * 毫秒一次的事，不是每帧。
     */
    const [tstate, setTstate] = useState<TransportState>({
        playing: false, recording: false, position: 0, duration: 0,
        looping: false, metronome: false
    });

    /* ---- 走带 --------------------------------------------------------- */

    useEffect(() => {
        const t = createTransport();
        transport.current = t;
        const off = t.subscribe(next => {
            setTstate(prev => (
                prev.playing === next.playing &&
                prev.recording === next.recording &&
                prev.duration === next.duration &&
                prev.looping === next.looping &&
                prev.metronome === next.metronome &&
                /* 播放中位置不算变化；停着的时候（seek）才算。 */
                (next.playing || prev.position === next.position)
                    ? prev
                    : next
            ));
        });
        return () => {
            off();
            previewAllOff(true);
            t.dispose();
        };
    }, []);

    /* 采样器要按角色查 soundId，`playerFor` 的签名里塞不下 targetId。 */
    useEffect(() => {
        setSampleTarget(targetId);
        return () => {
            setSampleTarget(null);
        };
    }, [targetId]);

    useEffect(() => () => {
        disposePlayers();
    }, []);

    /* ---- 载入 --------------------------------------------------------- */

    useEffect(() => {
        let dead = false;
        if (fileSource) {
            leaveSoundRef.current();
            transport.current?.stop();
            setPlusSession(null);
            setFileProblem(null);
            setHistory(null);
            filePristine.current = null;
            midiWarnings.current = [];
            dirty.current = false;
            navigated.current = true;
            setNavBack(false);
            setInEditor(true);
            loadedSound.current = null;
            draft.current = false;
            const source = getFileById(fileSource.id);
            const ext = source?.dataFormat.toLowerCase();
            if (!source) {
                setFileProblem(i18nT('无法读取此文件'));
                return;
            }
            const loadedBytes = readFileBytes(source.id);
            const loadCurrent = (): boolean => !dead && sourceRef.current === fileSource &&
                audioSource() === fileSource && readFileBytes(source.id) === loadedBytes;
            const load = async (): Promise<void> => {
                let fresh: SoundDoc;
                if (ext === 'mid' || ext === 'midi') {
                    const bytes = readFileBytes(source.id);
                    if (!bytes) throw new Error(i18nT('MIDI 文件已被删除'));
                    const {score: parsed, warnings} = parseMidiWithReport(
                        bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
                    );
                    fresh = {kind: 'score', score: parsed};
                    midiWarnings.current = warnings;
                    if (warnings.length) toast.info(warnings.join('\n'));
                } else {
                    fresh = sampleDocFromBuffer(await decodeAudioFile(source.id));
                }
                if (!loadCurrent()) return;
                saved.current = fresh;
                filePristine.current = fresh;
                dirty.current = false;
                setHistory(createHistory(fresh));
                setShape(fresh.kind === 'score' ? 'score' : 'wave');
                if (fresh.kind === 'score') setTrackId(fresh.score.tracks[0]?.id ?? null);
                else setView({from: 0, to: Math.max(1, docLength(fresh))});
                setSelection(null);
                setOpenRegionId(null);
                setPicked(new Set());
                navigated.current = true;
                setNavBack(false);
                setInEditor(true);
            };
            void load().catch(e => {
                if (!loadCurrent()) return;
                setHistory(null);
                const message = i18nT('无法打开此文件：{message}', {message: String(e)});
                setFileProblem(message);
                toast.error(message);
            });
            return () => { dead = true; };
        }
        /*
         * 换声音之前先把上一条的改动落地。
         *
         * 自动保存那 2.5 秒里切走的话，那几笔就永远丢了；三选一还没答的那条，
         * 按「只改这个角色」处理（对别的角色无损）再存。
         */
        leaveSoundRef.current();
        if (!targetId) {
            draft.current = false;
            loadedSound.current = null;
            setHistory(null);
            return;
        }
        /*
         * 草稿不跟着资源列表走。
         *
         * 「新建乐曲」建出来的曲子只活在内存里，`sounds.length` 还是 0 —— 一律
         * 清掉的话用户刚写的东西会被自己抹掉；一律不清的话，列表变了（热重载、
         * 换角色回来）又会出现"列表说 0 个声音、画布还画着上一个"的错位。
         * 所以按来路分：草稿留着，从资源读来的跟着资源重来。
         */
        if (!sounds.length) {
            if (!draft.current) {
                setHistory(null);
            }
            return;
        }
        // 草稿刚落地成这一条：手上这份文档就是它，不重读（见 promoted）
        if (promoted.current !== null) {
            if (promoted.current === `${targetId}:${selected}`) {
                promoted.current = null;
            }
            // 列表长度先变、选中项后变的那一次也在这里挡掉，等选中项到位
            return;
        }
        /*
         * 选中的这条就是手上这份文档（同一个条目、资源还是我们最后写进去的那份）：不重读。
         *
         * 上面那个标记只认得一种先后（长度先变、选中项后变）。实际上 setCurrentAsset 会让选中项
         * **先**到位、把标记清掉，列表长度跟着才变，这一趟就把刚落地的乐曲当成换了一条声音重读、
         * 关掉卷帘（#177 第二次）。按「是不是同一条、内容有没有被别人改过」判，不依赖事件先后；
         * 别处改了这条（资源库替换）时 assetId 和 lastWritten 对不上，照样重读。
         */
        const here = soundItemId(targetId, selected);
        const mine = loadedSound.current;
        if (here && mine && mine.targetId === targetId && mine.id === here &&
            lastWritten.current !== null && soundAssetId(targetId, here) === lastWritten.current) {
            return;
        }
        loadDoc(targetId, selected).then(doc => {
            if (dead || !doc) {
                return;
            }
            /* 从资源读出来的，不是草稿。 */
            draft.current = false;
            /*
             * 记下「现在是哪条」。从资源面板「在声音编辑器中打开」进来的那条，预置为
             * 全部更新（`presetShare` 读即删）。
             */
            const id = soundItemId(targetId, selected);
            loadedSound.current = id ? {
                targetId,
                id,
                soundId: soundIdOf(targetId, selected),
                share: presetShare.take(id)
            } : null;
            lastWritten.current = id ? soundAssetId(targetId, id) : null;
            /*
             * 刚读进来的这份就是「存过的」。
             *
             * 不记的话，下面那个自动保存 effect 看到一份新文档就会在 2.5 秒后把它
             * 原样存回去 —— 什么都没改也存，被共用的条目会被当成改动分叉。
             */
            saved.current = doc;
            dirty.current = false;
            /*
             * 换文档先把走带停掉。
             *
             * 不停的话正在放的那首会**无缝接着放新的乐谱** —— 走带只是被
             * setScore 换了内容，播放头和 interval 都还在跑，听上去像是一首歌
             * 中途变成了另一首。
             */
            transport.current?.stop();
            setHistory(createHistory(doc));
            setSelection(null);
            setRegion(null);
            setMarkers([]);
            /* 换了一条声音就回到编曲台 —— 上一首曲子的片段 id 在这一首里不存在。 */
            setOpenRegionId(null);
            setPicked(new Set());
            if (doc.kind === 'sample') {
                setView({from: 0, to: Math.max(1, docLength(doc))});
                setShape(s => (s === 'score' || s === 'instrument' ? 'wave' : s));
            } else if (doc.kind === 'score') {
                setTrackId(doc.score.tracks[0]?.id ?? null);
                setShape('score');
            } else {
                setShape('instrument');
            }
        }).catch(() => {
            toast.error('这个声音打不开');
        });
        return () => {
            dead = true;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [fileMode ? null : targetId, fileMode ? null : selected, fileMode ? null : sounds.length,
        fileMode ? null : reloadTick, fileSource?.id, fileSource?.revision]);

    /* 撤销栈是个外部 store，订阅它而不是把文档塞进 state。 */
    const doc = useSyncExternalStore(
        useCallback(
            (fn: () => void) => (history ? history.subscribe(fn) : () => undefined),
            [history]
        ),
        () => history?.doc ?? null
    );

    const sample = doc && isSampleDoc(doc) ? doc : null;
    const score = doc?.kind === 'score' ? doc.score : null;
    // 声音会异步加载。等文档和当前选中的声音对上后再恢复它的 Plus 草稿。
    const plusKey = !fileMode && score && targetId && plusSession?.targetId === targetId && (
        draft.current
            ? plusDraftKey.current === plusSession.key
            : selectedSoundItemId && loadedSound.current?.targetId === targetId &&
                loadedSound.current.id === selectedSoundItemId &&
                plusSoundSessionKey(targetId, selectedSoundItemId) === plusSession.key
    ) ? plusSession.key : null;

    /*
     * 乐曲和音色在波形/频谱形态下看什么。
     *
     * 一首乐曲存回去之后是一个**带 `gsco` chunk 的 WAV**，`data` 里是渲染好的
     * 音频。切到波形形态时 `sample` 是 null —— 直接说"这个声音是空的"是误导，
     * 它明明有十秒声音。所以这里把 data 解出来当只读波形给它看。
     *
     * 只读：改了也没处存（真正的源是乐谱），所以动作一律挡回去，见 `onWaveAction`。
     */
    const renderedCache = useRef<{buffer: AudioBuffer; doc: SampleDoc} | null>(null);
    const rendered = useMemo(() => {
        if (fileMode || sample || !doc || !targetId || !sounds.length) {
            return null;
        }
        const buffer = soundBuffer(targetId, selected);
        if (!buffer) {
            return null;
        }
        /*
         * 按 **AudioBuffer 的身份**缓存，不按依赖数组。
         *
         * `doc` 每改一个音符就是新对象，而这个 memo 依赖它 —— 不缓存的话编谱时
         * 每敲一个音符都会重造一份采样文档，下游的 `renderClipsSync` 跟着分配
         * 72 MB 再混音一遍 900 万个采样。204 秒的曲子上这就是"卡得要死"。
         *
         * 同一条资源的 AudioBuffer 是同一个对象，换了声音才会变。
         */
        if (renderedCache.current?.buffer === buffer) {
            return renderedCache.current.doc;
        }
        const made = sampleDocFromBuffer(collapseIdentical(buffer));
        renderedCache.current = {buffer, doc: made};
        return made;
        /*
         * `assetSeq` 在依赖里，**这是这个 memo 能跟上渲染的唯一办法**。
         *
         * 渲染完之后 VM 里那条资源的 AudioBuffer 换了一个新对象，但这个 memo
         * 原来的依赖（乐谱、序号、声音条数）**一个都没变** —— 于是它不重算，
         * `soundBuffer()` 不会被再读一次，波形和频谱上还挂着渲染前那一帧占位，
         * 显示"全长 0.000 秒"，而外面列表页已经能放了。
         *
         * eslint 看不出 `assetSeq` 被用在哪（它只出现在依赖里），所以要压一行。
         */
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [sample, doc, targetId, selected, sounds.length, assetSeq, fileMode]);

    /** 波形/频谱实际画的那份：自己的采样，或者乐曲渲染出来的结果。 */
    const shown = sample ?? rendered;
    const readOnly = !sample && !!rendered;

    useEffect(() => {
        if (!followMedia) return undefined;
        return registerMediaDirty('audio', () => fileSaveBusy.current ||
            (!!sourceRef.current && !!doc && !!filePristine.current && doc !== filePristine.current));
    }, [doc, followMedia]);
    useEffect(() => {
        if (!followMedia) return undefined;
        return registerMediaLeaveGuard('audio', why => {
        if (fileSaveBusy.current) return false;
        if (!sourceRef.current || !doc || !filePristine.current || doc === filePristine.current) return true;
        return window.confirm(why === 'close'
            ? i18nT('这个文件有未保存的声音修改。确定放弃修改并关闭吗？')
            : i18nT('这个文件有未保存的声音修改。确定放弃修改并切换文件吗？'));
        });
    }, [doc, followMedia]);
    useEffect(() => {
        if (!fileMode) filePristine.current = null;
    }, [fileMode]);

    const saveFile = useCallback(async () => {
        if (!file || !doc || !fileSource || fileSaveBusy.current) return;
        if (!canEdit('edit.code')) { toast.warn(i18nT('没有编辑代码文件的权限')); return; }
        const savingSource = fileSource;
        const stillCurrent = (): boolean => sourceRef.current === savingSource && audioSource() === savingSource &&
            canEdit('edit.code');
        fileSaveBusy.current = true;
        setFileSaving(true);
        const ext = file.dataFormat.toLowerCase();
        const startedExternal = mediaExternalRevision('audio');
        try {
            const confirmOverwrite = (): boolean => mediaExternalRevision('audio') === 0 ||
                window.confirm(i18nT('文件已在别处更新。确定用本地修改覆盖远端版本吗？'));
            if (ext === 'mid' || ext === 'midi') {
                if (doc.kind !== 'score') throw new Error(i18nT('MIDI 文件只能保存乐谱'));
                const losses = [...new Set([...midiWarnings.current, ...midiLosses(doc.score)])];
                if (losses.length) {
                    const action = await askChoice(i18nT('保存 MIDI 时可能丢失信息'), losses.join('；'), [
                        {key: 'save', label: i18nT('覆盖原 MIDI'), detail: i18nT('覆盖原文件，所列信息无法保留。')},
                        {key: 'copy', label: i18nT('另存为 MIDI'), detail: i18nT('生成新文件，保留原文件。'), primary: true},
                        {key: 'cancel', label: i18nT('取消')}
                    ], 'cancel');
                    if (action === 'cancel' || !stillCurrent()) return;
                    if (action === 'copy') {
                        const made = saveMidiAsCopy(file.id, writeMidi(doc.score));
                        toast.success(i18nT('已另存为 {path}', {path: made}));
                        filePristine.current = doc;
                        return;
                    }
                }
                if (!confirmOverwrite()) return;
                writeFileBytesById(file.id, writeMidi(doc.score));
            } else if (doc.kind === 'sample' && (ext === 'mp3' || ext === 'ogg' || ext === 'oga' || ext === 'aac' || ext === 'm4a' || ext === 'opus' || ext === 'flac')) {
                const supported = ext === 'mp3';
                const action = await askChoice(ext === 'flac' ? i18nT('另存无损音频') : i18nT('保存有损音频'),
                    supported ? i18nT('再次压缩 MP3 会降低音质，请选择保存方式。') :
                        i18nT('当前没有可靠的 {format} 原格式编码器；原文件不会被覆盖，可另存无损 WAV。',
                            {format: ext.toUpperCase()}), [
                    {key: 'original', disabled: !supported,
                        label: supported ? i18nT('保存为原格式 MP3') : i18nT('保存为原格式 {format}', {format: ext.toUpperCase()}),
                        detail: supported ? i18nT('覆盖原文件，重新编码可能降低音质。') : i18nT('没有可靠的原格式编码器，此选项不可用。')},
                    {key: 'wav', label: i18nT('另存为无损 WAV'), detail: i18nT('保留原文件；生成一个更大的新 WAV 文件。'), primary: true},
                    {key: 'cancel', label: i18nT('取消')}
                ], 'cancel');
                if (action === 'cancel' || !stillCurrent()) return;
                if (action === 'original') {
                    if (!confirmOverwrite()) return;
                    saveAudioMp3(file.id, doc);
                }
                else {
                    const path = saveAudioAsWav(file.id, doc);
                    toast.success(i18nT('已另存为 {path}（原文件保留）', {path: path}));
                    filePristine.current = doc;
                    return;
                }
            } else if (doc.kind === 'sample' && ext === 'wav') {
                if (!confirmOverwrite()) return;
                saveAudioWav(file.id, doc);
            } else {
                throw new Error(i18nT('这个格式暂不能编码；请选择支持的文件格式'));
            }
            if (stillCurrent()) {
                filePristine.current = doc;
                if (mediaExternalRevision('audio') === startedExternal) clearMediaExternalRevision('audio');
            }
            toast.success(i18nT('已保存回原文件'));
        } catch (error) {
            toast.error(i18nT('保存失败：{message}', {message: error instanceof Error ? error.message : String(error)}));
        } finally {
            fileSaveBusy.current = false;
            setFileSaving(false);
        }
    }, [file, doc, fileSource]);

    const returnToPreview = useCallback(async (): Promise<boolean> => {
        if (fileSaveBusy.current) return false;
        const source = sourceRef.current;
        if (!source || !doc || !filePristine.current || doc === filePristine.current) {
            transport.current?.stop();
            return true;
        }
        const action = await askChoice(i18nT('返回音频预览'), i18nT('这份音频有未保存的修改。'), [
            {key: 'save', label: i18nT('保存后返回预览'), primary: true},
            {key: 'discard', label: i18nT('放弃修改并返回预览')},
            {key: 'cancel', label: i18nT('取消')}
        ], 'cancel');
        if (action === 'cancel' || sourceRef.current !== source) return false;
        if (action === 'save') {
            await saveFile();
            if (sourceRef.current !== source || filePristine.current !== doc) return false;
        }
        if (action === 'discard') {
            // Reset editing state to original bytes on the next explicit edit, never
            // silently retain a discarded wave document behind the read-only player.
            const pristine = sampleDocFromBuffer(await decodeAudioFile(source.id));
            if (sourceRef.current !== source) return false;
            setHistory(createHistory(pristine));
            filePristine.current = pristine;
            saved.current = pristine;
            dirty.current = false;
            if (mediaExternalRevision('audio')) clearMediaExternalRevision('audio');
        }
        transport.current?.stop();
        return true;
    }, [doc, saveFile]);
    useEffect(() => {
        if (!followMedia) return undefined;
        return registerAudioModeGuard(async mode => {
            try { return mode === 'preview' ? await returnToPreview() : true; }
            catch (error) {
                toast.error(i18nT('无法打开此文件：{message}', {message: String(error)}));
                return false;
            }
        });
    }, [followMedia, returnToPreview]);
    useEffect(() => { if (filePreview) transport.current?.stop(); }, [filePreview]);

    /*
     * 音量包络要**认得出是同一条**。
     *
     * 原来这里是画的时候现写一个 `{points: []}` 字面量 —— 每次渲染都是新对象，
     * `WaveView` 里 `paintBase` 的依赖跟着变，于是整条波形重画一次。播放时外壳
     * 每帧渲染一次，这就是每帧全量重画（实测 303 次 / 5 秒）。
     */
    const gain = shown?.clips[0]?.gain;
    const envelope = useMemo(
        () => (typeof gain === 'object' ? gain : EMPTY_ENVELOPE),
        [gain]
    );

    /*
     * 换了画的东西就把视口铺满它。
     *
     * 载入那段只在 `kind === 'sample'` 时设过视口，而乐曲走的是上面这条只读回退
     * —— 视口会停在初始的 `{from: 0, to: 1}`，也就是**一个采样宽**。表现是波形
     * 区只剩一条中线、标尺只有一个 `0:00.000`，看着像"没画出来"。
     *
     * 全览模式跟随剪切后的长度（含撤销/重做），否则删掉的部分看上去仍是一片空白。
     * 用户缩放过的视口只夹回有效区间，不无条件重置缩放。
     */
    const previousSampleLength = useRef(1);
    useEffect(() => {
        const total = shown ? docLength(shown) : 0;
        const previous = previousSampleLength.current;
        previousSampleLength.current = Math.max(1, total);
        if (!shown) {
            return;
        }
        setView(v => fitSampleViewport(v, previous, total));
    }, [shown]);
    const track = useMemo(
        () => score?.tracks.find(t => t.id === trackId) ?? score?.tracks[0] ?? null,
        [score, trackId]
    );

    /**
     * 打开着的那个片段。
     *
     * 按 id 现查而不是存一份 —— 片段被删掉、或者撤销回到它还不存在的那一步，
     * 这里就自然退回 `null`，编曲台重新露出来，不会卡在一个不存在的片段里。
     */
    const openRegion = useMemo(
        () => (score && openRegionId ? findRegion(score, openRegionId) : null),
        [score, openRegionId]
    );
    /** 正在编的音符属于哪个片段。片段编辑器之外一律没有。 */
    const editing = openRegion?.region ?? null;

    /**
     * 全局撤销 / 重做。
     *
     * 挂在 window 上而不是某个视图里：撤销栈是整份文档的，编曲台、卷帘、鼓机、
     * 波形、频谱都往同一个栈上写，哪个视图开着 Ctrl+Z 都得是同一件事。
     *
     * 三个避让：输入框和 contentEditable 里让浏览器自己撤销文字；`isComposing`
     * 时不动（中文输入法组字中途按下的键不算快捷键）。
     */
    useEffect(() => {
        const onKey = (e: KeyboardEvent): void => {
            // Plus 页有自己的走带/撤销；原乐曲的快捷键不能在这里生效。
            if (plusKey) return;
            if (!(e.ctrlKey || e.metaKey) || e.isComposing) {
                return;
            }
            const at = document.activeElement;
            if (at instanceof HTMLInputElement
                || at instanceof HTMLTextAreaElement
                || (at instanceof HTMLElement && at.isContentEditable)) {
                return;
            }
            const key = e.key.toLowerCase();
            if (key !== 'z' && key !== 'y') {
                return;
            }
            e.preventDefault();
            /* Ctrl+Y 和 Ctrl+Shift+Z 都是重做 —— 两派习惯都认。 */
            if (key === 'y' || e.shiftKey) {
                history?.redo();
            } else {
                history?.undo();
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [history, plusKey]);

    // 切到 Plus 时停掉原乐曲，避免两个播放器同时响。
    useEffect(() => {
        if (plusKey) transport.current?.stop();
    }, [plusKey]);

    /**
     * 编曲台底部被它自己的东西占掉了多高。
     *
     * 右下角那排浮动按钮据此往上让 —— 编曲台展开混音曲线槽之后，它们本来会正好
     * 压在槽的右半边上：那块地方既画不了曲线、按钮自己也贴着一条深色条带。
     * 只有编曲台知道槽开没开、有多高，所以由它报上来（`onBottomInset`）。
     */
    const [bottomInset, setBottomInset] = useState(0);

    /* 音色库的加载状态。它是个外部 store，订阅它而不是往 state 里抄一份。 */
    const sf = useSyncExternalStore(subscribeSoundfont, soundfontState);
    /** 试听用哪个乐器。-1 = 跟着当前选中的轨道。 */
    const [audition, setAudition] = useState(-1);

    /*
     * 进编辑器就把音色库拉起来。
     *
     * 上次选的可能是自己传的那一份，那个要读 IndexedDB 才认得出来
     * （`loadSoundfont` 内部会等）—— 不在这儿起头的话，第一个音会用默认库发出来，
     * 然后突然换成用户选的那份。
     */
    useEffect(() => {
        void loadSoundfont();
    }, []);

    /**
     * 试听。
     *
     * 换完音色库最想做的事就是"听听有没有区别"，而那需要一段有音高、有衰减、
     * 听得出音色的东西 —— 一个大三和弦够了。走 `previewNote`，和卷帘上点音符
     * 是同一条路，所以听到的就是这条轨真正会发的声音。
     */
    const onAudition = useCallback(() => {
        /* -1 = 跟着当前这条轨，别的就是指定的 GM 音色号。 */
        const inst: Instrument = audition < 0
            ? (track?.instrument ?? {type: 'gm', program: 0})
            : {type: 'gm', program: audition};
        [60, 64, 67, 72].forEach((pitch, i) => {
            window.setTimeout(() => previewNote(inst, pitch, 100), i * 140);
        });
    }, [track, audition]);

    /* 音源设置是一整个对话框，走带条这里只留一个入口。 */
    const [sfDialog, setSfDialog] = useState(false);

    const soundfontMenu = useMemo(() => (
        <>
            <Btn icon="settings" onClick={() => setSfDialog(true)}>{i18nT('音源设置')}</Btn>
            <Hint>
                {sf.status === 'loading'
                    ? i18nT('下载中 {p} / {p2} MB', {p: (sf.loaded / 1048576).toFixed(1), p2: (sf.total / 1048576).toFixed(1)})
                    : sf.status === 'ready'
                        ? sf.name
                        : sf.status === 'fallback'
                            ? (sf.reason ?? i18nT('加载失败，正在使用出厂采样'))
                            : i18nT('未加载')}
            </Hint>
            {/* 试听哪个乐器要能选：不然只能听当前轨那一个，比不了别的。 */}
            <Row label={i18nT('试听')}>
                <Select
                    value={audition}
                    options={AUDITION_INSTRUMENTS}
                    onChange={setAudition}
                    className="is-sm"
                    aria-label={i18nT('试听乐器')}
                />
            </Row>
            <Btn icon="play" onClick={onAudition}>{i18nT('试听一个和弦')}</Btn>
        </>
    ), [sf, onAudition, audition]);
    /**
     * 曲子里有 GM 轨就先把音色库拉起来。
     *
     * 不这么做也能响（第一个音会自己触发加载），但那样用户按下播放之后要盯着
     * 十几 MB 下完才出声，中间没有任何交代。在这儿起头，进度条就能在他还在
     * 摆片段的时候跑完。
     */
    useEffect(() => {
        if (score?.tracks.some(t => t.instrument.type === 'gm')) {
            void loadSoundfont();
        }
    }, [score]);

    /**
     * 这首曲子还没渲染过音频。
     *
     * 判据是资源里那段音频只有一帧（`placeholderAudio`）—— 乐谱存进工程时写的就是
     * 那个壳。真渲染出来的音频结尾一定带两秒尾巴，不会只有一帧。
     */
    const needsRender = useMemo(() => {
        if (doc?.kind !== 'score') {
            return false;
        }
        /* 还没落地的草稿，当然没渲染过。 */
        if (draft.current) {
            return true;
        }
        /*
         * 判据取 `sounds` 里那条的采样数，**和声音列表用的是同一份数据**。
         *
         * 不走 `soundBuffer()`：那是 VM 解码缓存，渲染完之后这个组件确实重渲染了
         * （列表上的时长已经变成 10.0 秒），但从缓存里拿到的仍是旧的那一帧，于是
         * 按钮一直写着"渲染音频"。列表数据是同一次更新里刷新的，跟着它最准。
         */
        return (sounds.find(s => s.index === selected)?.sampleCount ?? 0) <= 1;
    }, [doc, sounds, selected]);

    /**
     * 工程里可以放到轨道上的音频。
     *
     * `soundId` 而不是序号：删掉前面一个声音会让所有序号整体挪位，而片段里存
     * 的引用不会跟着动 —— 那就指到别的声音上去了。采样器早就是这么引用的。
     */
    const audioChoices = useMemo(() => sounds
        .filter(s => s.index !== selected && s.sampleCount > 1)
        .map(s => {
            const id = targetId ? soundIdOf(targetId, s.index) : null;
            return id
                ? {soundId: id, name: s.name, seconds: s.rate > 0 ? s.sampleCount / s.rate : 0}
                : null;
        })
        .filter((x): x is {soundId: string; name: string; seconds: number} => x !== null),
    [sounds, selected, targetId]);

    const channels = useMemo(() => (shown ? renderClipsSync(shown) : null), [shown]);
    /*
     * 频谱按这个 key 记住上一次的分析结果。
     *
     * **必须跟着文档的身份走，不能靠"剪辑条数 + 长度"这种摘要。** 一次频谱操作
     * （衰减、静音、修复）既不改剪辑条数也不改长度 —— 摘要不变，频谱视图就认为
     * 不用重算，于是静默地留着处理之前的那张图，看起来像"降噪没生效"。
     *
     * 所以用一个只增不减的版本号：`shown` 换了对象就 +1。
     */
    const shownSeq = useRef(0);
    const shownVersion = useMemo(() => ++shownSeq.current, [shown]);
    const sourceKey = useMemo(
        () => `${targetId ?? ''}:${selected}:${shownVersion}`,
        [targetId, selected, shownVersion]
    );

    /**
     * 交给走带播放的那段音频。
     *
     * 两条路：**没编辑过**就直接用 VM 手里那份 `AudioBuffer`（零拷贝，而且引用
     * 稳定 —— 走带对同一个引用是空操作，换引用会打断正在放的声音）；编辑过了
     * 才按 `channels` 现造一份。
     *
     * 判据是"摆平之后的第 0 声道就是 VM 那份的第 0 声道"—— `renderClipsSync`
     * 对未编辑的单剪辑文档直接返回原数组，所以这个恒等比较成立。
     */
    const playBuffer = useMemo(() => {
        if (!channels || !channels.length || !channels[0].length) {
            return null;
        }
        const back = !fileMode && targetId ? soundBuffer(targetId, selected) : null;
        if (back &&
            back.numberOfChannels === channels.length &&
            back.length === channels[0].length &&
            back.getChannelData(0) === channels[0]) {
            return back;
        }
        const made = new AudioBuffer({
            length: channels[0].length,
            numberOfChannels: channels.length,
            sampleRate: shown?.sampleRate ?? 44100
        });
        channels.forEach((c, i) => made.copyToChannel(c as Float32Array<ArrayBuffer>, i));
        return made;
    }, [channels, targetId, selected, shown, fileMode]);

    /*
     * 走带该放什么。
     *
     * 乐曲走乐谱模式（位置按拍、live 合成），采样走采样模式（位置按秒）。
     * 第一版只接了乐谱这一条，于是上传或素材库来的声音在走带上时长恒为 0、
     * 按播放键是在放一首空乐谱 —— 用户报的就是这个。
     */
    useEffect(() => {
        const t = transport.current;
        if (!t) {
            return;
        }
        /*
         * 乐曲在波形 / 频谱页看的是渲染出来的音频，走带也得放那段音频、按秒算：
         * 走带条在这两页不收 score，读数按「分:秒」念，可乐谱模式的 duration 是拍数，
         * 于是 17.8 秒的曲子显示成 1:04（64 拍当成 64 秒）。
         */
        if (score && shape !== 'wave' && shape !== 'spectrum') {
            t.setAudio(null);
            t.setScore(score);
        } else {
            if (score) {
                t.setScore(score);
            }
            t.setAudio(playBuffer);
        }
    }, [score, playBuffer, shape]);

    /* ---- 改文档 ------------------------------------------------------- */

    const onScore = useCallback((next: Score) => {
        if (!history || doc?.kind !== 'score') {
            return;
        }
        const before = doc.score;
        history.do({
            label: i18nT('编辑乐谱'),
            apply: d => (d.kind === 'score' ? {...d, score: next} : d),
            invert: d => (d.kind === 'score' ? {...d, score: before} : d)
        });
    }, [history, doc]);

    const onInstrumentDoc = useCallback((next: Instrument) => {
        if (!history || doc?.kind !== 'instrument') {
            return;
        }
        const before = doc.instrument;
        history.do({
            label: i18nT('编辑音色'),
            apply: d => (d.kind === 'instrument' ? {...d, instrument: next} : d),
            invert: d => (d.kind === 'instrument' ? {...d, instrument: before} : d)
        });
    }, [history, doc]);

    /* ---- 波形的十一个动作 --------------------------------------------- */

    const onWaveAction = useCallback((action: WaveAction, range: FrameRange | null) => {
        if (readOnly) {
            toast.info('这是乐曲渲染出来的波形，要改请回编谱形态');
            return;
        }
        if (!history || !sample) {
            return;
        }
        const r = range ?? {from: 0, to: docLength(sample)};
        const [from, to] = clampRange(sample, r.from, r.to);
        const at = range ? range.from : 0;

        switch (action) {
        case 'copy':
            clipboard.current = copyPiece(sample, from, to);
            setSoundClipboard(clipboard.current);
            toast.info('已复制');
            return;
        case 'cut':
            clipboard.current = copyPiece(sample, from, to);
            setSoundClipboard(clipboard.current);
            history.do(cutCommand(from, to));
            setSelection(null);
            return;
        case 'delete':
            history.do(cutCommand(from, to, i18nT('删除')));
            setSelection(null);
            return;
        case 'paste':
            if (clipboard.current) {
                history.do(pasteCommand(clipboard.current, at));
            }
            return;
        case 'paste-mix':
            if (clipboard.current) {
                history.do(pasteMixCommand(clipboard.current, at));
            }
            return;
        case 'trim':
            history.do(trimCommand(from, to));
            setSelection(null);
            return;
        case 'silence':
            history.do(silenceCommand(from, to));
            return;
        case 'reverse':
            history.do(reverseCommand(from, to));
            return;
        case 'fade-in':
            history.do(fadeRangeCommand(from, to, 'in'));
            return;
        case 'fade-out':
            history.do(fadeRangeCommand(from, to, 'out'));
            return;
        case 'normalize':
            history.do(normalizeCommand(from, to));
            return;
        default:
            /*
             * 剩下的全是一键效果（回声、混响、变速……）。
             *
             * 统一在这儿收：它们的差别只在 `model/dsp/effects.ts` 里那个算法，
             * 到了这一层是同一件事 —— 对 [from, to) 做一次可撤销的改写。
             * 一个个写 case 只会让这个 switch 长一倍而没有多一点信息。
             */
            history.do(effectCommand(action, from, to));
            toast.success(i18nT('{p}已完成，可撤销', {p: effectName(action)}));
            return;
        }
    }, [history, sample]);

    /* ---- 频谱：算完写回采样 ------------------------------------------- */

    const stft = useMemo<StftParams>(
        () => ({size: stftSize, sampleRate: sample?.sampleRate ?? 44100}),
        [stftSize, sample]
    );

    /**
     * 跑一趟 Worker，把结果烤进文档。
     *
     * 频谱编辑是**落笔就烤**的（设计文档 D3），所以这里不留活的效果层。
     * `spectral` 里那条流水账只是"你改过这里"的痕迹，不用来重建音频。
     */
    const runSpectral = useCallback(async (
        label: string, job: (channel: Float32Array) => Promise<Float32Array>, op?: SpectralOp
    ) => {
        if (!history || !sample || !channels) {
            return;
        }
        setBusy(true);
        try {
            const out: Float32Array[] = [];
            for (const channel of channels) {
                out.push(await job(channel));
            }
            history.do(bakeCommand(out, sample.sampleRate, label));
            if (op) {
                history.do(addSpectralCommand(op, label));
            }
        } catch {
            toast.error(`${label}没做成`);
        } finally {
            setBusy(false);
        }
    }, [history, sample, channels]);

    const onSpectralOp = useCallback((op: SpectralOp) => {
        void runSpectral(i18nT('频谱编辑'), channel => applySpectral(channel, stft, [op]), op);
    }, [runSpectral, stft]);

    const onDenoise = useCallback((settings: DenoiseSettings) => {
        void runSpectral(i18nT('降噪'), channel => runDenoise(channel, stft, settings));
    }, [runSpectral, stft]);

    const onHum = useCallback((base: 50 | 60) => {
        void runSpectral(i18nT('去嗡嗡'), channel => removeHum(channel, stft.sampleRate, base, 8));
    }, [runSpectral, stft]);

    const onExtract = useCallback(async (op: SpectralOp) => {
        if (!history || !sample || !channels || !targetId) {
            return;
        }
        setBusy(true);
        try {
            const kept: Float32Array[] = [];
            const taken: Float32Array[] = [];
            for (const channel of channels) {
                kept.push(await applySpectral(channel, stft, [op]));
                taken.push(await applySpectral(channel, stft, [
                    {...op, id: `${op.id}-inv`, action: 'attenuate', amountDb: 0}
                ]));
            }
            const ctx = new OfflineAudioContext(taken.length, taken[0].length, sample.sampleRate);
            const buffer = ctx.createBuffer(taken.length, taken[0].length, sample.sampleRate);
            taken.forEach((c, i) => buffer.copyToChannel(c as Float32Array<ArrayBuffer>, i));
            await addSound(targetId, i18nT('提取的声音'), buffer);
            history.do(bakeCommand(kept, sample.sampleRate, i18nT('提取为新声音')));
            toast.success(i18nT('已提取，可在声音列表中查看'));
        } catch {
            toast.error('提取没做成');
        } finally {
            setBusy(false);
        }
    }, [history, sample, channels, stft, targetId]);

    /* ---- 存回 --------------------------------------------------------- */

    /**
     * 存回声音。
     *
     * `silent` 是自动保存用的：不弹进度岛、不弹 toast。自动保存每隔几秒就可能跑
     * 一次，每次都闪一下进度条和"已存回声音"会烦死人，而且**渲染进度岛会盖住
     * 右下角**，正好是用户在编曲台上拖片段的地方。
     */
    const store = useCallback(async (silent = false, render = false) => {
        if (!doc || !targetId || fileMode) {
            return;
        }
        /*
         * 写到哪条，在第一个 await 之前定下来：渲染要等好几秒，等回来时用户可能
         * 已经切到别的声音，`loadedSound` 指向的是那一条了。
         */
        const where = loadedSound.current;
        const setProgress = silent ? () => undefined : setProgressState;
        const toastOk = silent ? () => undefined : toast.success;
        const toastBad = silent ? () => undefined : toast.error;
        /**
         * 存回。`propagate` 是三选一的答案 —— 缺省 false 时 VM 见到别的用法就分叉。
         * 声音已经被删了 VM 会 throw「声音已被删除」：这份文档没有归宿，丢掉。
         */
        const write = async (buffer: AudioBuffer, chunks: Parameters<typeof storeSound>[3]) => {
            // 没有归宿（读进来之后被资源面板删掉了）：和 VM 说的是同一句话。
            if (!where) {
                throw new Error(i18nT('声音已被删除'));
            }
            writing.current = true;
            try {
                await storeSound(targetId, where.id, buffer, chunks, {
                    propagate: where.share === 'all'
                });
                lastWritten.current = soundAssetId(targetId, where.id);
            } finally {
                writing.current = false;
            }
        };
        setProgress({label: i18nT('正在渲染'), value: 0});
        /*
         * 「新建乐曲」建出来的文档还没有对应的资源（它只活在内存里），
         * 这时候要新增一条而不是覆盖第 `selected` 条 —— 那条根本不存在。
         */
        try {
            if (draft.current && doc.kind === 'score') {
                const fresh = doc.score;
                const sessionKey = plusDraftKey.current;
                /*
                 * **建曲子的那一刻就落进工程**，不等渲染。
                 *
                 * 乐谱本身就是工程文件：音符、乐器、速度、拍号全在 `gsco` 数据块
                 * 里，存下来只是编码一段 JSON 加一帧静音的壳，几毫秒的事。渲染音频
                 * 是另一件事 —— 一首导入的 MIDI 要烤几分钟，把"保存"绑在它上面，
                 * 结果就是人写完歌关掉窗口，歌没了。
                 */
                const buffer = render
                    ? await renderScore(fresh, {
                        sampleRate: EXPORT_RATE,
                        channels: EXPORT_CHANNELS,
                        onProgress: value => setProgress({label: i18nT('正在渲染'), value})
                    })
                    : placeholderAudio();
                // 导入 MIDI 来的草稿沿用原文件名，别一律叫「乐曲」。
                promoted.current = PROMOTING;
                let at: number;
                try {
                    at = await addSound(
                        targetId,
                        draftName.current || i18nT('乐曲'),
                        buffer,
                        {gsco: fresh},
                        draftFolder.current
                    );
                } catch (error) {
                    promoted.current = null;
                    throw error;
                }
                /* 落地了，从此跟着资源走。 */
                draft.current = false;
                markPromoted(targetId, at);
                const itemId = soundItemId(targetId, at);
                if (sessionKey && itemId) bindPlusDraftToSound(targetId, itemId, sessionKey);
                if (plusDraftKey.current === sessionKey) plusDraftKey.current = null;
                setCurrentAsset(targetId, 'sound', at);
                setAssetSeq(v => v + 1);
                toastOk(render ? i18nT('已渲染并保存为新声音') : i18nT('已保存为新声音'));
                return;
            }
            /*
             * 「新建音色」「做成乐器」建出来的也是草稿，一样要新增而不是覆盖。
             *
             * 少了这一段的后果是**静默丢失**：下面那条覆盖用的分支拿
             * `soundBuffer(targetId, selected)`，草稿没有对应的资源，它返回
             * null，于是 `if (buffer)` 直接不成立 —— 不存、不报错、不提示，
             * 用户做完一个音色点保存，什么都没发生。
             *
             * 壳用一帧静音：音色本身（音区、包络、滤波）全在 `gins` 数据块里，
             * 采样是按 soundId 引用列表里已有的资源，不内嵌。和乐曲一个道理。
             */
            if (draft.current && doc.kind === 'instrument') {
                promoted.current = PROMOTING;
                let at: number;
                try {
                    at = await addSound(
                        targetId,
                        draftName.current || doc.name || i18nT('我的音色'),
                        placeholderAudio(),
                        {ginst: doc.instrument},
                        draftFolder.current
                    );
                } catch (error) {
                    promoted.current = null;
                    throw error;
                }
                draft.current = false;
                markPromoted(targetId, at);
                setCurrentAsset(targetId, 'sound', at);
                setAssetSeq(v => v + 1);
                toastOk(i18nT('音色已保存到声音列表，可在乐器选择器中选用'));
                return;
            }
            if (doc.kind === 'score') {
                /*
                 * 自动保存遇到**大曲子**时不重渲染音频，只把乐谱那一段写回去。
                 *
                 * 自动保存要挡的是"改完随手关掉，曲子没了"，而曲子是**音符**，
                 * 不是那段渲染出来的音频。小曲子渲染一次不到一秒，照常渲染，
                 * 工程里的音频和音符始终一致；大曲子就不行了 —— 一首导入的 MIDI
                 * （11 轨、2121 个音符、三分钟）实测单次离线渲染 **两分钟以上**，
                 * 每 2.5 秒来一遍等于把编辑器焊死。
                 *
                 * 大曲子自动保存之后，工程里那条声音的**音频还是上一次手动保存
                 * 时的**，音符却是新的。所以「存回声音」那个按钮留着，而且是主
                 * 按钮 —— 它才是"把这首曲子渲染成音频"的那一下。
                 */
                /*
                 * 默认只更新乐谱，**音频原样留着**（第一次存时是那一帧占位）。
                 * 只有显式点「渲染音频」才真的去烤。
                 */
                const current = where?.soundId ? bufferBySoundId(targetId, where.soundId) : null;
                const buffer = render
                    ? await renderScore(doc.score, {
                        sampleRate: EXPORT_RATE,
                        channels: EXPORT_CHANNELS,
                        onProgress: value => setProgress({label: i18nT('正在渲染'), value})
                    })
                    : (current ?? placeholderAudio());
                await write(buffer, {gsco: doc.score});
            } else if (doc.kind === 'sample') {
                const buffer = await renderClips(doc, value =>
                    setProgress({label: i18nT('正在渲染'), value}));
                await write(buffer, {
                    gclp: {
                        clips: doc.clips.map(({source: _s, ...rest}) => rest as Omit<Clip, 'source'>),
                        spectral: doc.spectral,
                        effects: doc.effects
                    }
                });
            } else {
                const buffer = where?.soundId ? bufferBySoundId(targetId, where.soundId) : null;
                if (buffer) {
                    await write(buffer, {ginst: doc.instrument});
                }
            }
            setAssetSeq(v => v + 1);
            toastOk(i18nT('已保存到声音'));
        } catch (err) {
            if (err instanceof Error && (err.message === '声音已被删除' || err.message === i18nT('声音已被删除'))) {
                // 资源面板在别处把它删了：不再往它身上写。
                if (loadedSound.current === where) {
                    loadedSound.current = null;
                }
                dirty.current = false;
                toast.info(err.message);
            } else {
                /*
                 * 把原因带上。光一句「存回失败」谁也查不了：渲染卡在 67% 报这个，
                 * 用户和我们都只能猜。控制台留全一份，toast 上给一行。
                 */
                console.error('[sound2] 存回失败', err);
                const why = err instanceof Error ? err.message : String(err);
                toastBad(why ? i18nT('保存失败：{p}', {p: why.slice(0, 80)}) : i18nT('保存失败'));
            }
        } finally {
            setProgress(null);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [doc, targetId, selected, sounds.length, fileMode]);

    /**
     * 第一次改动落下时问一句：这段声音别处还在用，改动是全部更新还是只改这个角色。
     *
     * 只问一次（答案记在 `loadedSound.share` 上，随声音切换重置）；只有一处在用、
     * 没有资源库、或者从资源面板预置过的都不问。问的时候改动已经在文档里，所以
     * 没有「取消」——Esc 等于只改这个角色。返回 true 表示问了，`then` 会在答完之后
     * 跑；返回 false 调用方自己接着做。
     */
    const askShareIfNeeded = (then: () => void): boolean => {
        const where = loadedSound.current;
        // 草稿（新建乐曲 / 音色）还不是任何条目的用法，`loadedSound` 里是上一条的。
        if (draft.current || !where || where.share !== null || choiceOpen.current) {
            return false;
        }
        // 协作里不问、不分叉（评审 2.5）
        if (inCollab()) {
            where.share = 'all';
            return false;
        }
        const libraryId = soundLibraryId(where.targetId, where.id);
        const info = libraryId ? libraryInfo(libraryId) : null;
        if (!info || info.uses <= 1) {
            return false;
        }
        const others = info.usages.filter(u => u.itemId !== where.id);
        const currentScene = getScenesSnapshot().currentId;
        const shown = others.slice(0, 3).map(u => {
            const elsewhere = u.sceneId && u.sceneId !== currentScene ? i18nT('{sceneName}的', {sceneName: u.sceneName}) : '';
            return `${elsewhere}${u.targetName} · ${String(u.name ?? '')}`;
        });
        choiceOpen.current = true;
        afterChoice.current = then;
        setChoice({
            others: others.length || info.uses - 1,
            entry: info.name,
            shown
        });
        return true;
    };

    const decide = (key: string): void => {
        choiceOpen.current = false;
        setChoice(null);
        const then = afterChoice.current;
        afterChoice.current = null;
        const where = loadedSound.current;
        if (!where) {
            return;
        }
        where.share = key === 'all' ? 'all' : 'fork';
        if (where.share === 'fork') {
            forkSound(where.targetId, where.id);
        }
        then?.();
    };

    /*
     * 编辑器已经开着这条声音时点「在声音编辑器中打开」：装载 effect 不重跑，那里的
     * take 轮不到。在 set 的当口直接接过预置；正开着的三选一按「全部更新」收掉。
     */
    useEffect(() => presetShare.subscribe(itemId => {
        const where = loadedSound.current;
        if (!where || where.id !== itemId) {
            return;
        }
        const got = presetShare.take(itemId);
        if (!got) {
            return;
        }
        where.share = got;
        if (choiceOpen.current) {
            choiceOpen.current = false;
            setChoice(null);
            const then = afterChoice.current;
            afterChoice.current = null;
            then?.();
        }
    }), []);

    /** 手动存回（不渲染）。乐谱其实一直在自动存，这个按钮留给采样和音色。 */
    const onStore = useCallback(() => {
        // 采样只有这一条存回的路，所以三选一在这儿问。
        if (!askShareIfNeeded(() => void store(false))) {
            void store(false);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [store]);

    /** 渲染音频：把这首曲子烤成真正的声音，之后在 Scratch 里才播得出来。 */
    const onRender = useCallback(() => {
        if (!askShareIfNeeded(() => void store(false, true))) {
            void store(false, true);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [store]);

    /* ---- 自动保存 ----------------------------------------------------- */

    /**
     * 最新的那份 `store`，给防抖定时器和卸载时的兜底用。
     *
     * 定时器里不能直接闭包住 `store`：它每次 `doc` 变都是一个新函数，闭包住的
     * 那份存的会是**几秒前的乐谱**。
     */
    const storeRef = useRef(store);
    storeRef.current = store;

    /** 正在存的时候不要再排一次，存完了再看有没有新的改动。 */
    const saving = useRef(false);
    const dirty = useRef(false);
    const docRef = useRef(doc);
    docRef.current = doc;
    /**
     * 上一次存下去的就是这一份文档。
     *
     * 撤销栈的文档是不可变的，所以比对象身份就够了，不用比内容。没有它的话
     * **新建乐曲会白存两次**：第一次 `addSound` 之后 `selected` 变了，加载效果
     * 会把这条声音重新读一遍，读出来是一份内容相同但身份不同的文档，于是又被
     * 当成"改过了"。
     */
    const saved = useRef<SoundDoc | null>(null);

    const flush = useCallback(async () => {
        // 三选一还没答：改动留在文档里，答完再存（decide 会再叫一次）。
        if (saving.current || choiceOpen.current) {
            return;
        }
        saving.current = true;
        try {
            while (dirty.current) {
                dirty.current = false;
                saved.current = docRef.current;
                await storeRef.current(true);
            }
        } finally {
            saving.current = false;
        }
    }, []);

    /**
     * 编完自动存回去。
     *
     * 用户的原话是"人家做完音乐没保存，把音乐编辑器的窗口一关音乐就没了"——
     * 手动保存在这种编辑器里就是个陷阱：没人会在每次改完之后想起去点它。
     *
     * 几个取舍：
     *
     * - **只有乐曲和音色自动存**。采样（上传/素材库来的音频）不自动存：存一次
     *   要把整段音频重新编码一遍，一条三分钟的歌是几十 MB，几秒钟一次会把工程
     *   拖垮；而且采样上的操作（裁剪、频谱修补）本来就是一下一下明确做的。
     * - **防抖 2.5 秒**：一次拖动、一串连点算一次保存，不是每个音符存一次。
     * - **静默**：不弹进度、不弹 toast（见 `store` 的 `silent`）。
     * - **卸载时再存一次**：关面板、切角色都会走到这儿，这是"一关就没了"的
     *   最后一道闸。不能 await（组件已经在拆了），但 VM 那边的写入不依赖 React，
     *   照样会完成。
     */
    useEffect(() => {
        if (!doc || !targetId || fileMode || doc === saved.current) {
            return;
        }
        const wasClean = !dirty.current;
        dirty.current = true;
        // 干净 → 脏的那一刻问一次；之后的改动都归同一个答案。
        if (wasClean) {
            askShareIfNeeded(() => void flush());
        }
        // 采样（上传/素材库音频）不跑 2.5 秒定时重编码，但保持 dirty=true，
        // 切声音、返回列表或关闭面板时由 leaveSound 自动保存一次，避免修改白费（#706）。
        if (doc.kind === 'sample') {
            return;
        }
        /*
         * 协作里新建的乐曲 / 音色（草稿）马上存成一条声音：存了才有条目 id，别人才看得到它、
         * 跟随的人才能跟进来；乐谱之后的改动走实时同步，不靠这里。
         */
        const soon = draft.current && inCollab() ? 0 : AUTOSAVE_MS;
        const timer = window.setTimeout(() => void flush(), soon);
        return () => window.clearTimeout(timer);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [doc, targetId, flush, fileMode]);

    /*
     * 协作的跟随 / 跳转：声音编辑器里"在哪一页"（列表还是编辑器、开着哪个片段的钢琴卷帘）
     * 报出去；跟随时按对方的页翻过来。条目 id 由 where 的 sound 带（选中哪一条），这里只管页。
     */
    useEffect(() => {
        if (!fileMode) reportEditorPage('sound', {inEditor, region: inEditor ? openRegionId : null});
    }, [inEditor, openRegionId, fileMode]);
    useEffect(() => registerEditorPage('sound', state => {
        const want = state as {inEditor?: boolean; region?: string | null} | null;
        if (!want) {
            return;
        }
        if (want.inEditor) {
            navigated.current = true;
            setNavBack(false);
            setInEditor(true);
            setOpenRegionId(want.region ?? null);
        } else {
            backToListRef.current();
        }
    }), []);
    useEffect(() => () => reportEditorPage('sound', null), []);
    /* 自动化脚本读文档、像用户一样改一步（照 paint2 的 __paint2）。 */
    useEffect(() => {
        (window as unknown as {__sound2?: unknown}).__sound2 = {
            doc,
            history,
            loadedId: loadedSound.current?.id ?? null,
            newScore: () => onNewScoreRef.current(),
            openRegion: (id: string | null) => {
                if (id) {
                    setInEditor(true);
                }
                setOpenRegionId(id);
            },
            inEditor,
            openRegionId,
            backToList: () => backToListRef.current()
        };
    });

    /*
     * 协作（阶段 2）：乐谱在协作文档里实时同步（轨道 / 片段 / 音符按 id）。
     *
     * 别人改的换进撤销栈的当前文档（`replace`，不进栈）；自动保存照常把它渲染成声音 ——
     * 这一步只在正开着这首曲子的人那边做，别人拿到的是渲染好的 md5（评审 2.4）。
     * 采样（波形）不实时合并：破坏性编辑以整段声音为单位同步（REQ-SND-3）。
     */
    const scoreSession = useRef<MediaSession | null>(null);
    /* 协作里：两个人开着同一条声音才互相看得见指针（按声音条目 id）。 */
    const [collabView, setCollabView] = useState<string | null>(null);
    const remoteScore = useRef<unknown>(null);
    const openedWith = useRef<unknown>(null);
    const soundKey = loadedSound.current && doc?.kind === 'score'
        ? `${loadedSound.current.targetId}/${loadedSound.current.id}` : '';
    useEffect(() => {
        const ydoc = collabSync()?.doc;
        const where = loadedSound.current;
        if (!ydoc || !where || !history || history.doc.kind !== 'score') {
            return;
        }
        const h = history;
        /*
         * 打开时手上这份是从声音文件里读的，可能比文档旧（别人刚改过、还没存成声音）。
         * 它只在文档里还没有这首曲子时当第一版用；之后不能当成"本地改动"推出去，
         * 否则一打开就把别人刚写的音符盖掉。
         */
        openedWith.current = (h.doc as {score: unknown}).score;
        const session = openScore(ydoc, where.id, openedWith.current, next => {
            remoteScore.current = next;
            h.replace({kind: 'score', score: next as never});
        }, () => !canEdit('edit.sounds'));
        scoreSession.current = session;
        setCollabView(where.id);
        return () => {
            session.close();
            scoreSession.current = null;
            setCollabView(null);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [soundKey, history]);
    useEffect(() => {
        if (!scoreSession.current || doc?.kind !== 'score' || doc.score === remoteScore.current ||
            doc.score === openedWith.current) {
            return;
        }
        scoreSession.current.push(doc.score);
    }, [doc]);

    /**
     * 离开这条声音（切声音、关面板）：把没落地的改动存掉。
     *
     * 三选一还没答的按「只改这个角色」处理 —— 组件都要拆了没法再问，而分叉对别的
     * 角色无损；丢改动不可取。
     */
    const leaveSound = (): void => {
        const where = loadedSound.current;
        if (where && dirty.current && choiceOpen.current) {
            choiceOpen.current = false;
            afterChoice.current = null;
            setChoice(null);
            where.share = 'fork';
            forkSound(where.targetId, where.id);
            toast.info('已改为独立副本');
        }
        if (dirty.current) {
            void flush();
        }
    };
    const leaveSoundRef = useRef(leaveSound);
    leaveSoundRef.current = leaveSound;

    useEffect(() => () => leaveSoundRef.current(), []);

    /** 从列表点进一条声音。 */
    const openSound = useCallback((index: number) => {
        if (!targetId) {
            return;
        }
        if (fileSource) {
            clearMediaSource('audio');
            if (audioSource() !== null) return;
        }
        const id = soundItemId(targetId, index);
        const key = id && plusSoundSessionKey(targetId, id);
        setPlusSession(key ? {targetId, key} : null);
        setCurrentAsset(targetId, 'sound', index);
        setNavBack(false);
        navigated.current = true;
        setInEditor(true);
    }, [targetId, fileSource]);

    /** 翻回列表页。走带要停 —— 列表页没有走带条，声音还在响就没人能停下它了。 */
    const showList = useCallback(() => {
        transport.current?.stop();
        leaveSoundRef.current();
        setPlusSession(null);
        setNavBack(true);
        navigated.current = true;
        setInEditor(false);
    }, []);

    /**
     * 「← 声音库」：回到手上这条声音所在的那一层，刚改的东西就在眼前（从角色栏、搜索结果点进来的也一样）。
     * 草稿还没有位置，被删掉的那条（`loadedSound` 已清空）也没有：列表原来停在哪就回哪。
     */
    const backToList = useCallback(() => {
        if (targetId && !draft.current && loadedSound.current) {
            const home = listAssets(targetId, 'sound')[selected];
            if (home) {
                setListPlace(targetId, home.folder);
            }
        }
        showList();
    }, [targetId, selected, showList]);
    const backToListRef = useRef(backToList);
    backToListRef.current = backToList;

    const openMusicPlus = useOpenMusicPlus();
    useEffect(() => {
        if (!openMusicPlus || !plusKey || !targetId || !inEditor) return;
        openMusicPlus({targetId, key: plusKey, followMedia, name: draft.current ? draftName.current : sounds.find(x => x.index === selected)?.name});
        backToList();
    }, [openMusicPlus, plusKey, targetId, inEditor, followMedia, backToList, sounds, selected]);

    /*
     * 资源面板「在声音编辑器中打开」：选中不等于进编辑器，得真的翻进去。请求可能先于
     * `targetId` 切到位（面板刚被打开、编辑目标刚换），先记着，等角色对上再开。
     */
    const wantOpen = useRef<OpenSoundRequest | null>(null);
    useEffect(() => {
        const tryOpen = (): void => {
            const req = wantOpen.current;
            if (!req || req.targetId !== targetId) {
                return;
            }
            wantOpen.current = null;
            openSound(req.index);
        };
        wantOpen.current = takeOpenSoundRequest() ?? wantOpen.current;
        tryOpen();
        return onOpenSoundRequest(req => {
            wantOpen.current = req;
            tryOpen();
        });
    }, [targetId, openSound]);

    /*
     * 别处改了这条声音。
     *
     * 资源面板的「替换文件」「全部更新」的传播、「删除并从角色移除」都不经过这个
     * 编辑器；不听的话，下一次自动保存会把旧内容写回去，替换就静默丢了。
     *
     * 自己存回发的那一下（`origin === 'editor'`，或正处在存回栈里）要跳过 ——
     * 它是同步发的，不跳过就是每次存回都重读一遍文档。改名只带 name，也跳过。
     */
    useEffect(() => onSoundsChanged((tid, change) => {
        const where = loadedSound.current;
        if (!where || tid !== where.targetId || !Array.isArray(change)) {
            return;
        }
        const [op, id, data] = change;
        if (id !== where.id) {
            return;
        }
        if (op === 'delete') {
            loadedSound.current = null;
            dirty.current = false;
            if (choiceOpen.current) {
                choiceOpen.current = false;
                afterChoice.current = null;
                setChoice(null);
            }
            // 自己在列表里删的（origin 'editor'）不必提醒；资源面板、远端删的才说一声。
            if (data?.origin !== 'editor') {
                toast.info('声音已被删除');
            }
            backToList();
            return;
        }
        if (op !== 'update' || !data || data.origin === 'editor' || writing.current) {
            return;
        }
        if (typeof data.assetId !== 'string' || data.assetId === lastWritten.current) {
            return;
        }
        if (scoreSession.current) {
            // 协作里乐谱由协作会话管；渲染出来的声音换了只需刷新波形缓存
            setAssetSeq(v => v + 1);
            return;
        }
        if (!dirty.current || inCollab()) {
            // 文档是干净的：照新内容重读。缓存了 buffer 的那些 memo 也要跟上。
            setAssetSeq(v => v + 1);
            setReloadTick(t => t + 1);
            return;
        }
        /*
         * 文档里有没存的改动：别处的新内容已经进了这条声音，我们这份是在旧的上
         * 改的。两边都不该丢 —— 把这个用法分出去，我们的改动落在副本上，别的角色
         * 留着替换后的。
         */
        if (choiceOpen.current) {
            choiceOpen.current = false;
            afterChoice.current = null;
            setChoice(null);
        }
        where.share = 'fork';
        forkSound(where.targetId, where.id);
        toast.info('这段声音在别处被改了，已改为独立副本');
        void flush();
    }), [backToList, flush]);

    /* ---- MIDI 进出 ----------------------------------------------------- */

    /**
     * 导入一个 .mid。
     *
     * 进来的是**乐谱**（能继续编的音符），不是采样 —— 和「上传音频」是两条路。
     * 落成一份草稿，第一次自动保存时才变成真的资源；这样导错了直接关掉就完了，
     * 不会在声音列表里留一条垃圾。
     *
     * 解析器认不下来的东西（控制器、弯音、超长的挂音…）会以警告的形式报回来，
     * 一条条弹出来太吵，所以合成一条 toast，全文写在里面。
     */
    const onImportMidi = useCallback(async (file: File, folder = listPlaceOf(targetId)) => {
        try {
            const bytes = await file.arrayBuffer();
            const {score: fresh, warnings} = parseMidiWithReport(bytes);
            if (!fresh.tracks.length) {
                toast.error('这个 MIDI 里没有能导入的音符');
                return;
            }
            /* 同上：导入是换一首曲子，正在放的那首必须先停。 */
            transport.current?.stop();
            draft.current = true;
            /* 记住原文件名：再导出去时还叫这个，而不是一律「乐曲.mid」。 */
            draftName.current = file.name.replace(/\.(midi?|MIDI?)$/, '') || i18nT('乐曲');
            draftFolder.current = folder;
            plusDraftKey.current = null;
            setPlusSession(null);
            setHistory(createHistory({kind: 'score', score: fresh}));
            setTrackId(fresh.tracks[0]?.id ?? null);
            setPicked(new Set());
            setOpenRegionId(null);
            setShape('score');
            setNavBack(false);
            navigated.current = true;
            setInEditor(true);
            const notes = fresh.tracks.reduce(
                (sum, t) => sum + t.regions.reduce((n, r) => n + r.notes.length, 0), 0
            );
            toast.success(i18nT('已导入 {length} 条轨道、{notes} 个音符', {length: fresh.tracks.length, notes}));
            if (warnings.length) {
                toast.info(warnings.join('\n'));
            }
        } catch (error) {
            toast.error(`MIDI 读不了：${error instanceof Error ? error.message : i18nT('格式不正确')}`);
        }
    }, [targetId]);

    /**
     * 导出成 .mid。
     *
     * 走浏览器下载，不进声音列表 —— 导出的目的就是拿去别的软件里用。
     * 文件名跟着资源名走，没有名字（草稿）就叫「乐曲」。
     */
    const onExportMidi = useCallback(() => {
        if (!doc || doc.kind !== 'score' || !allowTakeOut()) {
            return;
        }
        try {
            const bytes = writeMidi(doc.score);
            const blob = new Blob([bytes as BlobPart], {type: 'audio/midi'});
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            // 草稿还没有资源名，用导入时那个文件名；都没有才叫「乐曲」。
            const base = (draft.current ? draftName.current : sounds[selected]?.name)
                || draftName.current || i18nT('乐曲');
            a.download = `${base}.mid`;
            a.click();
            // 立刻撤销会让某些浏览器来不及开始下载，推到下一轮事件循环。
            setTimeout(() => URL.revokeObjectURL(url), 0);
            toast.success(i18nT('已导出 MIDI'));
        } catch {
            toast.error('导出 MIDI 失败');
        }
    }, [doc, sounds, selected]);

    /**
     * 工坊开着没有，以及是不是带着一段声音进去的。
     *
     * `from` 是声音列表里那一条的 soundId —— 右键「做成乐器」走这条路，进去
     * 就已经有音源了，省掉再选一次。
     */
    const [making, setMaking] = useState<{from: string | null} | null>(null);

    /**
     * 用乐器库里的一件。
     *
     * `materialize` 会把它自带的采样补进当前作品并重写音区的引用 —— 库在
     * IndexedDB 里、只存在于这台机器上，而**一首歌的声音不该取决于听的人电脑
     * 里有什么**。落完之后作品是自足的，别人打开也听得到。
     */
    const useLibraryInstrument = useCallback(async (id: string): Promise<Instrument | null> => {
        if (!targetId) {
            return null;
        }
        try {
            return await materialize(id, async (name, wav) => {
                const buffer = await ctx().decodeAudioData(wav.slice(0));
                const at = await addSound(targetId, name, buffer);
                setAssetSeq(v => v + 1);
                return soundIdOf(targetId, at);
            });
        } catch {
            toast.error('这件乐器的采样加不进来');
            return null;
        }
    }, [targetId]);

    const onNewScore = useCallback(() => {
        const fresh = emptyScore();
        transport.current?.stop();
        draft.current = true;
        /* 新建的曲子不该继承上一次导入的文件名。 */
        draftName.current = '';
        draftFolder.current = listPlaceOf(targetId);
        plusDraftKey.current = null;
        setPlusSession(null);
        setHistory(createHistory({kind: 'score', score: fresh}));
        setTrackId(fresh.tracks[0]?.id ?? null);
        setPicked(new Set());
        /* 新建的曲子从编曲台开始：先摆段落，再进去写音符。 */
        setOpenRegionId(null);
        setShape('score');
        /* 新建就是要开始写，直接进编辑器 —— 建完还停在列表页等于白点一下。 */
        setNavBack(false);
        navigated.current = true;
        setInEditor(true);
    }, [targetId]);
    const onNewScoreRef = useRef(onNewScore);
    onNewScoreRef.current = onNewScore;

    /** 新曲使用自己的草稿，不影响声音库里上一首曲子。 */
    const onNewScorePlus = useCallback(() => {
        if (!targetId) return;
        onNewScore();
        const key = newPlusDraftKey(targetId);
        plusDraftKey.current = key;
        setPlusSession({targetId, key});
    }, [onNewScore, targetId]);

    /* ---- 检查器 ------------------------------------------------------- */

    const instrumentOptions = useMemo(() => [
        ...BUILTIN.map(b => ({value: `builtin:${b.index}`, label: b.name})),
        {value: 'drums', label: i18nT('打击乐')},
        {value: 'synth', label: i18nT('合成器')},
        {value: 'sampler', label: i18nT('自制采样')}
    ], []);

    const instrumentValue = useMemo(() => {
        const inst = track?.instrument;
        if (!inst) {
            return '';
        }
        return inst.type === 'builtin' ? `builtin:${inst.index}` : inst.type;
    }, [track]);

    const onTrackPatch = useCallback((patch: Partial<Track>) => {
        if (score && track) {
            onScore(updateTrack(score, track.id, patch));
        }
    }, [score, track, onScore]);

    const onTrackInstrument = useCallback((value: string) => {
        let inst: Instrument;
        if (value.startsWith('builtin:')) {
            inst = {type: 'builtin', index: Number(value.slice(8))};
        } else if (value === 'drums') {
            inst = {type: 'drums'};
        } else if (value === 'synth') {
            inst = {type: 'synth', patch: {...DEFAULT_SYNTH}};
        } else {
            inst = {type: 'sampler', patch: {...DEFAULT_SAMPLER}};
        }
        onTrackPatch({instrument: inst});
    }, [onTrackPatch]);

    const pickedNotes = useMemo(
        () => (editing ? editing.notes.filter(n => picked.has(n.id)) : []),
        [editing, picked]
    );

    const keySig: KeyChange | undefined = useMemo(
        () => (score ? keyAt(score, tstate.position) : undefined),
        [score, tstate.position]
    );

    const inspectorTarget: InspectorTarget = useMemo(() => {
        if (shape === 'score') {
            if (pickedNotes.length) {
                return {kind: 'notes', notes: pickedNotes, key: keySig};
            }
            return track ? {kind: 'track', track} : {kind: 'none'};
        }
        /*
         * 音色页上检查器还是给这条轨。
         *
         * 这一页改的是**某一条轨的音源**，那"是哪条轨"就必须一直看得见 ——
         * 否则整屏旋钮不知道拧的是谁。顺带这里也是换音源、调音量声像的地方，
         * 不用为了换个乐器先切回编曲台。
         */
        if (shape === 'instrument' && score) {
            return track ? {kind: 'track', track} : {kind: 'none'};
        }
        if (sample && sample.clips.length) {
            return {kind: 'wave', clip: sample.clips[0], effects: sample.effects};
        }
        return {kind: 'none'};
    }, [shape, pickedNotes, keySig, track, sample, score]);

    const onEffects = useCallback((effects: Effect[]) => {
        if (!history) {
            return;
        }
        /* 音色页上检查器给的也是这条轨，效果链自然要落到同一条轨上。 */
        if ((shape === 'score' || shape === 'instrument') && score && track) {
            onScore(updateTrack(score, track.id, {effects}));
        } else if (sample) {
            history.do(setEffectsCommand(effects));
        }
    }, [history, shape, score, track, sample, onScore]);

    /**
     * 波形形态下改片段的增益和淡变。
     *
     * 第一版漏了这条线，结果「片段」那个分区默认展开却三根滑块全是灰的。
     */
    const onClip = useCallback((patch: {gain?: number; fadeIn?: Seconds; fadeOut?: Seconds}) => {
        const clip = sample?.clips[0];
        if (!history || !clip) {
            return;
        }
        if (patch.gain !== undefined) {
            history.do(setClipGainCommand(clip.id, patch.gain));
        }
        if (patch.fadeIn !== undefined || patch.fadeOut !== undefined) {
            history.do(setFadeCommand(
                clip.id, patch.fadeIn ?? clip.fadeIn, patch.fadeOut ?? clip.fadeOut
            ));
        }
    }, [history, sample]);

    const onNotesPatch = useCallback((patch: {velocity?: number; length?: number}) => {
        if (!score || !editing) {
            return;
        }
        onScore(setRegionNotes(score, editing.id, editing.notes.map(n =>
            (picked.has(n.id) ? {...n, ...patch} : n))));
    }, [score, editing, picked, onScore]);

    const onTranspose = useCallback((semis: number) => {
        if (!score || !editing) {
            return;
        }
        onScore(setRegionNotes(score, editing.id, editing.notes.map(n =>
            (picked.has(n.id)
                ? {...n, pitch: Math.min(127, Math.max(0, n.pitch + semis))}
                : n))));
    }, [score, editing, picked, onScore]);

    const barBeats = useMemo(
        () => (score ? beatsPerBar(meterAt(score.meter, 0)) : 4),
        [score]
    );

    /**
     * 和弦面板插进来的音符。
     *
     * 面板给的是**绝对拍**（它跟着播放头走，不知道片段的存在），落到片段里要减掉
     * 片段的起点。落在片段外面的和弦夹回片段内 —— 数据上留在外面不发声，用户按了
     * 一个键却什么也没听见，那是最难查的那种"坏了"。
     */
    const onInsertChord = useCallback((notes: Note[]) => {
        if (!score || !editing) {
            return;
        }
        const at = openRegion?.region.at ?? 0;
        const shifted = notes.map(n => ({
            ...n,
            start: Math.min(
                Math.max(0, n.start - at),
                Math.max(0, editing.length - Math.min(n.length, editing.length))
            )
        }));
        onScore(setRegionNotes(score, editing.id, [...editing.notes, ...shifted]));
    }, [score, editing, openRegion, onScore]);

    const backgrounds = useMemo(
        () => sounds.map(s => ({
            id: (targetId && soundIdOf(targetId, s.index)) || String(s.index),
            name: s.name
        })),
        [sounds, targetId]
    );

    /**
     * 列表上每条声音是什么。
     *
     * 按资源数和总字节缓存 —— 改一条声音会换掉它的 asset，字节总数几乎必然跟着
     * 变，所以这个 key 够用，而且不用每帧扫一遍。
     */
    const soundKinds = useMemo<SoundKind[]>(() => {
        if (!targetId) {
            return [];
        }
        return sounds.map(s => {
            const id = soundIdOf(targetId, s.index);
            if (!id) {
                return 'sample';
            }
            const hit = kindCache.get(id);
            if (hit) {
                return hit;
            }
            const kind = kindOfBytes(soundBytes(targetId, s.index));
            kindCache.set(id, kind);
            return kind;
        });
    }, [targetId, sounds]);


    const currentKind: SoundKind = doc
        ? doc.kind
        : (soundKinds[selected] ?? 'sample');

    /** 当前这条轨的音源有没有旋钮可转。有才给音色页，也才给「编辑音色」。 */
    const tweakable = hasPatch(track?.instrument);

    /*
     * 能切的形态跟着这条声音是什么走，切不过去的干脆不画。
     *
     * 乐曲多一页「音色」，但它是**长出来的**：一首曲子里只有用合成器 / 自制
     * 采样的轨才有参数可调，出厂乐器和 GM 的音色全在采样里。常驻的话四分之三
     * 的曲子点过去都是一句「没得调」，这正是当初把四个常驻按钮砍掉的原因。
     *
     * 这一页对着的是**某一条轨**，而形态是整份文档的状态 —— 两者对得上，是因为
     * 「哪条轨」记在 `trackId` 里，那同样是文档级的状态：换页不动它，只有换一条
     * 声音才重置。所以切走再切回来仍然是刚才那条轨。为免这件事要靠猜，面板标题
     * 上写着轨名，右栏的检查器在这一页也照常显示这条轨。
     */
    const shapes = useMemo(() => {
        const base = SHAPES_FOR[currentKind];
        return currentKind === 'score' && tweakable ? [...base, INSTRUMENT_SHAPE] : base;
    }, [currentKind, tweakable]);

    useEffect(() => {
        if (!shapes.some(s => s.value === shape)) {
            setShape(shapes[0].value);
        }
    }, [shapes, shape]);

    /* ---- 添加声音 ------------------------------------------------------ */

    const onUpload = useCallback(async (files: File[], folder = listPlaceOf(targetId)) => {
        if (!targetId || !files.length) {
            return;
        }
        try {
            for (const f of files) {
                await addSoundInto(await parseSoundFile(f), targetId, folder);
            }
            toast.success(files.length > 1 ? i18nT('已添加 {length} 段音频', {length: files.length}) : i18nT('已添加'));
        } catch (e) {
            toast.error(e instanceof Error ? e.message : i18nT('无法读取此文件'));
        }
    }, [targetId]);

    /**
     * 从桌面拖了音频文件到编曲台上：先加进工程，再放到那条轨上。
     *
     * 两件事都要做 —— 只放不加的话，片段引用的那个声音根本不存在；只加不放
     * 的话，用户拖的动作就白做了，还得自己再去菜单里找一遍。
     *
     * 多个文件**依次往后排**，不叠在一起：一次拖三段进来，用户要的是一条
     * 时间线上的三块，不是三块摞在同一拍上。
     */
    const onDropAudioToTrack = useCallback(async (
        files: File[], trackId: string, at: number
    ) => {
        if (!targetId || !score) {
            return;
        }
        let beat = at;
        let added = 0;
        let next: Score = score;
        for (const f of files) {
            if (/\.midi?$/i.test(f.name)) {
                continue;   // MIDI 不是音频，它走导入那条路
            }
            try {
                await uploadSound(f, targetId);
            } catch (e) {
                toast.error(e instanceof Error ? e.message : i18nT('无法读取「{name}」', {name: f.name}));
                continue;
            }
            /*
             * 刚加进去那个要**同步读**：`useSounds` 那份 state 要等 VM 的事件
             * 绕一圈才更新，而这里马上就要用它的 soundId。
             */
            const made = lastSound(targetId);
            if (!made) {
                continue;
            }
            next = addAudioRegion(next, trackId, beat, {
                soundId: made.soundId,
                name: made.name,
                offset: 0,
                gain: 1,
                fadeIn: 0,
                fadeOut: 0
            }, made.seconds);
            // 下一块接着排：找刚放进去的那一块，从它的末尾续。
            const put = next.tracks.find(t => t.id === trackId)?.regions
                .filter(r => r.audio).slice(-1)[0];
            beat = put ? put.at + put.length : beat;
            added++;
        }
        if (added) {
            onScore(next);
            toast.success(added > 1 ? i18nT('已放置 {added} 段音频', {added}) : i18nT('已放置'));
        }
    }, [targetId, score, onScore]);

    const onPickLibrary = useCallback((item: LibraryItem) => {
        setPicking(false);
        if (!targetId) {
            return;
        }
        addSoundFromLibrary(item, targetId, listPlaceOf(targetId))
            .then(() => toast.success(i18nT('已添加')))
            .catch((e: Error) => toast.error(e.message));
    }, [targetId]);

    /*
     * 删、改名、复制、分组全走 `files/assets.ts`，**不直接调 VM**。
     *
     * 那一层管着"文件夹"这件事：文件夹就是名字里的一个 `//`（`鼓组//底鼓`），
     * 所以改名必须只改斜杠后面那一截，否则一改名东西就从文件夹里掉出来了。
     * 它还负责重名去重和通知空文件夹的订阅者。
     */
    const onDeleteSound = useCallback((index: number) => {
        if (targetId) {
            deleteAsset(targetId, 'sound', index);
        }
    }, [targetId]);

    /* ---- 列表页的动作 -------------------------------------------------- */

    /** 改名。收的是**不带文件夹**的那一截，`renameAsset` 会把文件夹接回去。 */
    const onRenameSound = useCallback((index: number, base: string) => {
        if (targetId) {
            renameAsset(targetId, 'sound', index, base);
        }
    }, [targetId]);

    /**
     * 复制一条声音。
     *
     * 走 VM 自己的 `duplicateSound`（`duplicateAsset` 包了一层）：它整份资源
     * 字节照拷，所以 `gsco` / `gclp` / `ginst` 这些我们自己的数据块自动跟着过去
     * ——自己重新编码一遍反而有丢块的机会。
     */
    const onDuplicateSound = useCallback(async (index: number) => {
        if (!targetId) {
            return;
        }
        try {
            await duplicateAsset(targetId, 'sound', index);
            toast.success(i18nT('已创建副本'));
        } catch {
            toast.error('复制失败');
        }
    }, [targetId]);

    /* ---- 文件夹 ---- */

    /**
     * 文件夹清单（含空文件夹）在角色自己的 folders 里（`vm/tree.ts`），改它不一定伴随
     * `targetsUpdate`。这里单独订阅一次。
     */
    const [folderTick, setFolderTick] = useState(0);
    useEffect(() => onAssetFoldersChanged(() => setFolderTick(v => v + 1)), []);

    const folders = useMemo(
        () => (targetId ? listAssetFolders(targetId, 'sound') : []),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [targetId, sounds, folderTick]
    );

    const onMoveSound = useCallback((index: number, folder: string) => {
        if (targetId) {
            moveAsset(targetId, 'sound', index, folder);
        }
    }, [targetId]);

    /**
     * 资源库的声音拖进列表：给这个角色各加一个引用，再搬进当时停着的文件夹。
     *
     * VM 的 `useIn` 只会接在末尾，它回报的下标就是新来的那一条 —— 拖进来的和已有
     * 的可能同名，按名字找会找错。多选时**逐条 await**：并发发出去下标会互相打架。
     * 出错由 library.ts 自己 toast。
     */
    const onDropLibrary = useCallback((entryIds: string[], folder: string) => {
        if (!targetId) {
            return;
        }
        void (async () => {
            for (const id of entryIds) {
                const made = await useInTarget(id, targetId);
                if (made && folder) {
                    moveAsset(targetId, 'sound', made.index, folder);
                }
            }
        })();
    }, [targetId]);

    /**
     * 别的角色的一条声音拖进这条列表：复制一份给这个角色，落进它停着的文件夹。
     *
     * 和把声音拖到角色列表上的那个角色行是同一件事（`copyAssetTo`），只是这次
     * 落点是列表自己，还能顺手指定落进哪个文件夹。
     */
    const onCopyFrom = useCallback((fromTargetId: string, index: number, folder: string) => {
        if (!targetId) {
            return;
        }
        copyAssetTo(fromTargetId, 'sound', index, targetId, folder)
            .catch((err: Error) => toast.error(err.message));
    }, [targetId]);

    /** 列表菜单里的「改为独立副本」：把这一个用法从共用条目上分出去。 */
    const onForkSound = useCallback((index: number) => {
        if (!targetId) {
            return;
        }
        const id = soundItemId(targetId, index);
        if (id) {
            forkUsage(targetId, 'sound', id);
        }
    }, [targetId]);

    const onNewFolder = useCallback(
        (path: string) => (targetId ? createFolder(targetId, path) : ''),
        [targetId]
    );

    const onRenameFolder = useCallback((path: string, base: string) => {
        if (targetId) {
            // base 是新的最后一段；整条路径里的 / 是分隔符，名字里不能带
            renameFolder(targetId, path, joinPath(parentOf(path), base.replace(/\//g, ' ')));
        }
    }, [targetId]);

    const onMoveFolder = useCallback((path: string, into: string) => {
        if (targetId) {
            moveFolder(targetId, path, into);
        }
    }, [targetId]);

    const onDeleteFolder = useCallback((path: string) => {
        if (targetId) {
            deleteAssetFolder(targetId, 'sound', path);
        }
    }, [targetId]);

    /** 列表页上哪一条正在烤、烤到几成。编辑器里那条进度岛是另一份状态。 */
    const [baking, setBaking] = useState<{index: number; value: number} | null>(null);

    /**
     * 在列表页上把一首乐曲渲染成音频。
     *
     * 和编辑器里的「渲染音频」是同一件事，但**不需要先进去**：列表页的主用途
     * 就是"听听这条是什么"，而没渲染的乐曲是听不了的，把那一步摆在原地才闭环。
     *
     * 自己读文档而不是用 `store()` —— 后者只认当前打开的那条。
     */
    const onRenderIndex = useCallback(async (index: number) => {
        if (!targetId || baking) {
            return;
        }
        setBaking({index, value: 0});
        // 渲染要等好几秒，先把它的 id 记下：等回来时序号可能已经挪了。
        const id = soundItemId(targetId, index);
        try {
            const d = await loadDoc(targetId, index);
            if (!d || d.kind !== 'score' || !id) {
                toast.error('这条不是乐曲，没有可渲染的音符');
                return;
            }
            const buffer = await renderScore(d.score, {
                sampleRate: EXPORT_RATE,
                channels: EXPORT_CHANNELS,
                onProgress: value => setBaking({index, value})
            });
            /*
             * 从列表渲染不改音符，只是把同一份乐谱烤成音频 —— 共用这份乐谱的角色
             * 拿到的是同一段声音，所以一起更新，不问也不分叉。
             */
            await storeSound(targetId, id, buffer, {gsco: d.score}, {propagate: true});
            setAssetSeq(v => v + 1);
            toast.success(i18nT('已渲染，可播放'));
        } catch {
            toast.error('渲染失败');
        } finally {
            setBaking(null);
        }
    }, [targetId, baking]);

    /** 下载一段字节。导出 WAV 和导出 MIDI 共用。 */
    const download = useCallback((bytes: Uint8Array, name: string, type: string) => {
        if (!allowTakeOut()) {
            return;
        }
        const blob = new Blob([bytes as BlobPart], {type});
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = name;
        a.click();
        // 立刻撤销会让某些浏览器来不及开始下载，推到下一轮事件循环。
        setTimeout(() => URL.revokeObjectURL(url), 0);
    }, []);

    const onExportIndex = useCallback(async (index: number, as: 'wav' | 'midi') => {
        if (!targetId) {
            return;
        }
        // 文件名用不带文件夹的那一截：`鼓组//底鼓.wav` 在文件系统里是个坏名字。
        const name = sounds.find(s => s.index === index)?.name ?? i18nT('声音');
        try {
            if (as === 'wav') {
                const bytes = soundBytes(targetId, index);
                if (!bytes) {
                    toast.error('这条声音还没加载好');
                    return;
                }
                download(bytes, `${name}.wav`, 'audio/wav');
            } else {
                const d = await loadDoc(targetId, index);
                if (!d || d.kind !== 'score') {
                    toast.error('只有乐曲才导得出 MIDI');
                    return;
                }
                download(writeMidi(d.score), `${name}.mid`, 'audio/midi');
            }
            toast.success(i18nT('已导出'));
        } catch {
            toast.error('导出失败');
        }
    }, [targetId, sounds, download]);

    /* ---------------- 实时录制 ---------------- */

    /**
     * 正在录的那一次。
     *
     * `null` = 没在录。用 ref 不用 state：键盘的按下/松开是高频事件，每一下都
     * 重渲染一遍整个编辑器是没必要的；界面上要显示的"在录没在录"由走带自己的
     * `recording` 那一位负责。
     */
    const rec = useRef<{recorder: Recorder; regionId: string; regionAt: Beats} | null>(null);

    /** 此刻播放头在第几拍（绝对拍）。录制把按键时刻换算成拍全靠它。 */
    const beatNow = useCallback(
        (): Beats => transport.current?.state.position ?? 0,
        []
    );

    /**
     * 开始/停止录制。
     *
     * 开始时把播放头往前挪一小节当**预备拍**：没有这一段，第一个音永远是抢
     * 拍的 —— 人要先听到拍子才跟得上。预备拍里弹的东西由 `Recorder` 丢掉
     * （它知道从第几拍才开始收）。节拍器顺手打开，不然预备拍是一段静音，
     * 等于没有。
     */
    const onRecord = useCallback(() => {
        const t = transport.current;
        if (!t) {
            return;
        }
        if (rec.current) {
            /* 停：收尾、把音符落进片段，一次撤销。 */
            const {recorder, regionId, regionAt} = rec.current;
            rec.current = null;
            t.stop();
            const notes = recorder.finish(beatNow());
            if (notes.length && score) {
                /* 录到的是绝对拍，片段里存的是相对拍（ARRANGE-SPEC 铁律 1）。 */
                onScore(addNotes(
                    score, regionId,
                    notes.map(n => ({...n, start: Math.max(0, n.start - regionAt)}))
                ));
                toast.success(i18nT('已录制 {length} 个音符', {length: notes.length}));
            } else {
                toast.info('这一遍没录到音符');
            }
            return;
        }
        if (!openRegion || !score) {
            toast.error('先双击一个片段进去，录进来的音符要有地方落');
            return;
        }
        const from = t.state.position;
        rec.current = {
            recorder: createRecorder({
                from,
                /* 卷帘上那个量化格；选「关」时 grid 是 0，录成什么样就是什么样。 */
                grid,
                minLength: MIN_NOTE_LENGTH
            }),
            regionId: openRegion.region.id,
            regionAt: openRegion.region.at
        };
        t.setMetronome(true);
        t.play(Math.max(0, from - barBeats));
    }, [score, onScore, openRegion, grid, barBeats, beatNow]);

    /** 键盘/MIDI 按下。录着的时候记一笔，不录也照常出声。 */
    const onKeyNoteOn = useCallback((pitch: Midi, velocity: number) => {
        rec.current?.recorder.noteOn(pitch, velocity, beatNow());
        previewNoteOn(track?.instrument ?? {type: 'gm', program: 0}, pitch, velocity);
    }, [track, beatNow]);

    const onKeyNoteOff = useCallback((pitch: Midi) => {
        rec.current?.recorder.noteOff(pitch, beatNow());
        previewNoteOff(track?.instrument ?? {type: 'gm', program: 0}, pitch);
    }, [track, beatNow]);

    /**
     * 分轨导出：一条轨一个 WAV。
     *
     * 拿到别的软件里接着混、或者交给会混音的人，要的就是这个 —— 一个总混音
     * 文件是没法再拆开的。
     *
     * ## 为什么是一条一条下载，不打包
     *
     * 浏览器里打 zip 要引一个压缩库，而这套编辑器除 React 外**不加新依赖**。
     * 逐个下载的代价是浏览器会问一次"允许下载多个文件"，一次性的；而引一个
     * 库是永久的。取舍很清楚。
     *
     * 渲染是串行的：并行开十条 `OfflineAudioContext` 会把内存打满，而且它们
     * 抢的是同一颗 CPU，并行不会更快。中间报进度，因为十条轨是真的要等一会儿。
     */
    const onExportStems = useCallback(async (index: number) => {
        if (!targetId || baking) {
            return;
        }
        const d = await loadDoc(targetId, index);
        if (!d || d.kind !== 'score') {
            toast.error('只有乐曲才导得出分轨');
            return;
        }
        const tracks = d.score.tracks;
        if (!tracks.length) {
            toast.error('这首曲子还没有轨道');
            return;
        }
        const base = sounds.find(s => s.index === index)?.name ?? i18nT('乐曲');
        setBaking({index, value: 0});
        try {
            for (let i = 0; i < tracks.length; i++) {
                const one = soloScore(d.score, tracks[i].id);
                if (!one) {
                    continue;
                }
                const buffer = await renderScore(one, {
                    sampleRate: EXPORT_RATE,
                    channels: EXPORT_CHANNELS,
                    /* 每条轨自己的进度，再摊到整体进度上。 */
                    onProgress: v => setBaking({index, value: (i + v) / tracks.length})
                });
                /*
                 * 文件名带序号：轨道名可以重复（两条都叫「音轨 2」很常见），
                 * 不带序号的话后下载的那个会被系统改成 `xxx (1).wav`，顺序还乱。
                 */
                const no = String(i + 1).padStart(2, '0');
                const safe = tracks[i].name.replace(/[\/:*?"<>|]/g, '_');
                download(
                    encodeWav(buffer), `${base} - ${no} ${safe}.wav`, 'audio/wav'
                );
            }
            toast.success(i18nT('已导出 {length} 条分轨', {length: tracks.length}));
        } catch {
            toast.error('分轨导出失败');
        } finally {
            setBaking(null);
        }
    }, [targetId, baking, sounds, download]);

    /**
     * 拖文件到列表页上。
     *
     * 按扩展名分流：`.mid` 走乐谱那条路（进来是能编的音符），别的走上传。
     * 混着拖进来也行 —— 分开处理，不弹"这一堆里有不认识的"。
     * 落进松手的那个地方（`into`），文件夹卡片亮了，东西就该进那个文件夹。
     */
    const onDropFiles = useCallback((files: File[], into: string) => {
        const midis = files.filter(f => /\.midi?$/i.test(f.name));
        const audio = files.filter(f => !/\.midi?$/i.test(f.name));
        if (audio.length) {
            void onUpload(audio, into);
        }
        // 一次只开一首曲子：导入 MIDI 会直接进编辑器，开第二个只会盖掉第一个。
        if (midis.length) {
            void onImportMidi(midis[0], into);
            if (midis.length > 1) {
                toast.info('一次只能导入一个 MIDI，先开了第一个');
            }
        }
    }, [onUpload, onImportMidi]);

    /**
     * 列表页要的那份数据：资源列表、类型、资源 id、文件夹，拼成一份。
     *
     * 文件夹读声音自己的 folder 字段（`files/assets.ts`），名字就是名字。
     */
    const soundFolders = useMemo(
        () => (targetId ? listAssets(targetId, 'sound').map(a => a.folder) : []),
        // folderTick：只挪文件夹时 sounds 不一定变
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [targetId, sounds, folderTick]
    );

    const listItems = useMemo<SoundListItem[]>(
        () => sounds.map(s => ({
            index: s.index,
            name: s.name,
            base: s.name,
            folder: soundFolders[s.index] ?? '',
            sampleCount: s.sampleCount,
            rate: s.rate,
            kind: soundKinds[s.index] ?? 'sample',
            id: targetId ? soundIdOf(targetId, s.index) : null,
            libraryId: s.libraryId
        })),
        [sounds, soundKinds, soundFolders, targetId]
    );

    const bufferOf = useCallback(
        (index: number) => (targetId ? soundBuffer(targetId, index) : null),
        [targetId]
    );

    const sampleRefs = useMemo<SoundRef[]>(
        () => sounds
            .map(s => ({soundId: targetId ? soundIdOf(targetId, s.index) : null, name: s.name}))
            .filter((s): s is SoundRef => !!s.soundId),
        [sounds, targetId]
    );

    /* ---- 画 ----------------------------------------------------------- */

    if (!targetId && !fileMode) {
        return (
            <div className="s2 s2-shell">
                <div className="s2-stage">
                    <Empty icon="wave">{i18nT('请先选择角色')}</Empty>
                </div>
            </div>
        );
    }

    /*
     * 静止时播放头在哪（采样）。
     *
     * **播放中不看这个**：`WaveView` 和 `SpectrogramView` 手里有走带对象，在放的
     * 时候它们自己按帧从 `transport.state` 现读（那份是从 `ctx.currentTime` 反推
     * 的，比 React 的上一帧准）。这里只负责暂停/seek 之后那条不动的线 —— 原来
     * 这里写的是「没在放就给 null」，于是一暂停播放头整根消失。
     */
    const playFrame = sample ? Math.round(tstate.position * sample.sampleRate) : null;
    /*
     * 右栏这一页现在给不给。
     *
     * 页签和栏体读同一份答案 —— 分开判的话，页签没了而 `rail` 还停在那一页，
     * 右栏就会摊开一条什么都没有的空白。
     */
    const railShown = (page: RailPage): boolean => {
        /*
         * 键盘在编谱和音色两页都有用：音色页上它就是试听那一排琴键。
         *
         * 和弦只在**片段里**给 —— 面板本身早就这么判了（"按了却没地方落就是
         * 静默失败"），但页签一直照画不误，于是编曲台和音色页上点开它只有一条
         * 空白右栏。现在页签跟着面板一起判。
         */
        if (page === 'keys') {
            return shape === 'score' || shape === 'instrument';
        }
        if (page === 'chord') {
            return shape === 'score' && !!editing;
        }
        return true;
    };
    const railOpen = !plusKey && rail !== null && railShown(rail);

    /** 主区画什么。**每一条分支都必须有东西可画**（UI-SPEC 铁律 2）。 */
    const stage = (() => {
        /*
         * 先看有没有文档，再看有没有资源。
         *
         * 顺序反过来的话，「新建乐曲」建出来的曲子会被"这个角色还没有声音"盖住 ——
         * 它只活在内存里，还没往 VM 里加资源，`sounds.length` 仍然是 0。
         */
        if (!doc) {
            if (fileMode) return <Empty icon="wave">{fileProblem ?? i18nT('正在打开…')}</Empty>;
            return sounds.length ? (
                <Empty icon="wave">{i18nT('正在打开…')}</Empty>
            ) : (
                <Empty
                    icon="mic"
                    action={<Btn icon="notes" variant="primary" onClick={onNewScore}>{i18nT('新建乐曲')}</Btn>}
                >
                    {i18nT('这个角色还没有声音。')}<br />
                    {i18nT('可录制音频、从素材库选择，或直接编写乐曲。')}
                </Empty>
            );
        }

        if (plusKey) {
            return null;
        }

        if (shape === 'wave') {
            if (!shown || !docLength(shown)) {
                return <Empty icon="wave">{i18nT('这个声音是空的')}</Empty>;
            }
            return (
                <WaveView
                    doc={shown}
                    channels={channels}
                    toolsHost={toolHost}
                    selection={selection}
                    onSelection={setSelection}
                    view={view}
                    onView={setView}
                    playhead={playFrame}
                    onSeek={at => transport.current?.seek(at / (shown.sampleRate || 44100))}
                    transport={transport.current}
                    onAction={onWaveAction}
                    canPaste={!!clipboard.current}
                    markers={markers}
                    onMarkers={setMarkers}
                    surfaceKey={loadedSound.current ? `wave:${loadedSound.current.targetId}/${loadedSound.current.id}` : null}
                    envelope={envelope}
                    onEnvelope={env => {
                        /* 只读的那份（乐曲渲染结果）没有可改的剪辑。 */
                        const clip = sample?.clips[0];
                        if (history && clip) {
                            history.do(setEnvelopeCommand(clip.id, env));
                        }
                    }}
                />
            );
        }

        if (shape === 'spectrum') {
            if (!shown || !channels || !docLength(shown)) {
                return <Empty icon="spectrum">{i18nT('声音为空，无法显示频谱')}</Empty>;
            }
            return (
                <SpectrogramView
                    channel={channels[0]}
                    sampleRate={shown.sampleRate}
                    sourceKey={sourceKey}
                    view={view}
                    onView={setView}
                    playhead={playFrame}
                    onSeek={at => transport.current?.seek(at / (shown.sampleRate || 44100))}
                    transport={transport.current}
                    tool={tool}
                    region={region}
                    onRegion={setRegion}
                    size={stftSize}
                    onSize={setStftSize}
                >
                    <SpectralTools
                        toolsHost={toolHost}
                        tool={tool}
                        onTool={setTool}
                        region={region}
                        feather={feather}
                        onFeather={setFeather}
                        channel={channels[0]}
                        params={stft}
                        onOp={onSpectralOp}
                        onExtract={op => void onExtract(op)}
                        onDenoise={onDenoise}
                        onHum={onHum}
                        busy={busy}
                    />
                </SpectrogramView>
            );
        }

        if (shape === 'score') {
            if (!score) {
                return (
                    <Empty
                        icon="notes"
                        action={<Btn icon="notes" variant="primary" onClick={onNewScore}>{i18nT('新建乐曲')}</Btn>}
                    >
                        {i18nT('这个声音是一段采样，不是乐曲。')}<br />
                        {i18nT('如需编谱，请新建乐曲。')}
                    </Empty>
                );
            }
            /*
             * 编曲形态的两级：没打开片段就是编曲台，打开了才进音符。
             *
             * 停在编曲台是默认的那一级 —— 一首曲子的形状是"哪一段在哪儿、重复几遍"，
             * 音符是进去之后的事。
             */
            if (!editing || !openRegion) {
                return (
                    <ArrangeView
                        score={score}
                        onScore={onScore}
                        collabKey={collabView}
                        selectedTrackId={track?.id ?? null}
                        onSelectTrack={setTrackId}
                        playhead={tstate.position}
                        onSeek={beat => transport.current?.seek(beat)}
                        onOpenRegion={(tid, rid) => {
                            setTrackId(tid);
                            setPicked(new Set());
                            setOpenRegionId(rid);
                        }}
                        transport={transport.current}
                        onBottomInset={setBottomInset}
                        grid={grid}
                        /*
                         * 能放到轨道上的音频。
                         *
                         * 排除**正在编辑的这一条**：把一首曲子放进它自己里，
                         * 渲染时会去读它上一次渲染的结果，越滚越怪。
                         */
                        audioChoices={audioChoices}
                        onMakeInstrument={() => setMaking({from: null})}
                        resolveLibrary={useLibraryInstrument}
                        onDropAudio={onDropAudioToTrack}
                        onEditInstrument={tid => {
                            setTrackId(tid);
                            setShape('instrument');
                        }}
                    />
                );
            }
            /*
             * 鼓和旋律用**同一个卷帘**（Medly 也是这么做的）。
             *
             * 以前鼓走一张专用的格子（`ui/DrumGrid.tsx`，已删）。两套编辑器就是
             * 两套操作习惯：卷帘上会的框选、复制粘贴、Alt 拖复制、右键删，在那张
             * 格子上一个都不成立，而用户不会记得自己此刻在哪张脸上。而且那张格子
             * 的宽度是按格数硬算的，四小节就只占屏幕左边一小条。
             *
             * 卷帘自己认得鼓：轨道乐器是打击乐时，左边那列换成鼓件名、行范围换成
             * 这套鼓的键号、「跟着音阶」换成节奏型。换的只有这些，手势一个没变。
             */
            return (
                <PianoRoll
                    score={score}
                    collabKey={collabView}
                    trackId={openRegion.track.id}
                    regionId={editing.id}
                    onScore={onScore}
                    onBack={() => {
                        setPicked(new Set());
                        setOpenRegionId(null);
                    }}
                    selected={picked}
                    onSelected={setPicked}
                    playhead={tstate.position}
                    transport={transport.current}
                    onSeek={beat => transport.current?.seek(beat)}
                    grid={grid}
                    scaleFollow={scaleFollow}
                    onScaleFollow={setScaleFollow}
                    toolsHost={toolHost}
                    backgrounds={backgrounds}
                    backgroundId={backgroundId}
                    onBackgroundId={setBackgroundId}
                    background={null}
                />
            );
        }

        /* 音色形态 */
        const owned = doc.kind === 'instrument';
        const inst = owned ? doc.instrument : track?.instrument ?? null;
        const commit = owned ? onInstrumentDoc : (i: Instrument) => onTrackPatch({instrument: i});
        /*
         * 标题上写清楚拧的是谁的旋钮。
         *
         * 独立的音色文档写它自己的名字；轨道的音源写**轨名** —— 这一页是从某一条
         * 轨进来的，而形态切换器看上去是整份文档的，不写出来就只能靠记。
         */
        const instName = owned ? (doc.name || i18nT('我的音色')) : (track?.name ?? i18nT('音色'));
        if (!inst) {
            return <Empty icon="knob">{i18nT('请先选择轨道，或新建音色')}</Empty>;
        }
        if (inst.type === 'synth') {
            return (
                <SynthPanel
                    patch={inst.patch}
                    name={instName}
                    onChange={patch => commit({type: 'synth', patch})}
                />
            );
        }
        if (inst.type === 'sampler') {
            return (
                <SamplerPanel
                    patch={inst.patch}
                    targetId={targetId ?? ''}
                    sounds={sampleRefs}
                    name={instName}
                    onChange={patch => commit({type: 'sampler', patch})}
                />
            );
        }
        if (inst.type === 'gm') {
            return (
                <Empty icon="knob">
                    {i18nT(gmName(inst.program, inst.drums))} {i18nT('来自 GM 音色库，参数包含在采样中。')}<br />
                    {i18nT('如需调整音色，请将乐器切换为「合成器」或「自制采样」。')}
                </Empty>
            );
        }
        return (
            <Empty icon="knob">
                {i18nT('这一轨用的是出厂乐器，没有可调的参数。')}<br />
                {i18nT('如需自制音色，请将乐器切换为「合成器」或「自制采样」。')}
            </Empty>
        );
    })();

    /*
     * 添加声音的六条路：资源库、Scratch 素材库、上传、录音、新建乐曲、导入 MIDI。
     *
     * 列表页把它们摆进顶栏那个下拉里（`ui/SoundList.tsx`），这里只提供动作 ——
     * 上传、素材库、录音是老编辑器就有的，第一版全丢了，只剩「新建乐曲」，
     * 等于逼着人只能自制。
     */
    const addActions = {
        fromClipboard: () => {
            const piece = soundClipboard();
            if (!targetId || !piece) return;
            const folder = listPlaceOf(targetId);
            void renderClips(piece)
                .then(buffer => addSound(targetId, i18nT('声音'), buffer, undefined, folder))
                .then(() => setAssetSeq(v => v + 1))
                .catch(() => toast.error(i18nT('无法从剪贴板新建声音')));
        },
        library: () => setPicking(true),
        fromLibrary: () => setPickingLibrary(true),
        upload: () => filePick.current?.click(),
        record: () => setRecording(true),
        newScore: onNewScore,
        newScorePlus: onNewScorePlus,
        importMidi: () => midiPick.current?.click()
    };

    /* 文件框和弹窗。两页共用 —— 在编辑器里点"上传"，返回列表后对话框不该消失。 */
    const overlays = (
        <>
            {/* 这段声音被共用时，第一笔改动落下问一句。portal 到 body，放哪儿都一样。 */}
            {choice ? (
                <ChoiceDialog
                    title={i18nT('该声音还在其他 {others} 处使用', {others: choice.others})}
                    body={
                        <span>
                            {i18nT('「{entry}」也被 {who}{rest} 使用', {
                                entry: choice.entry,
                                who: choice.shown.join('、'),
                                rest: choice.others > choice.shown.length
                                    ? i18nT(' 等 {others} 处', {others: choice.others})
                                    : ''
                            })}
                        </span>
                    }
                    choices={[
                        {key: 'fork', label: i18nT('仅修改此角色')},
                        {key: 'all', label: i18nT('全部更新'), primary: true}
                    ]}
                    onChoose={decide}
                    escapeKey="fork"
                />
            ) : null}
            {/*
              * 乐器工坊。挂在最外面，因为它是一个盖住全屏的对话框 —— 它不属于
              * 列表页也不属于编辑器页，两边都能开它。
              */}
            {making ? (
                <InstrumentMaker
                    sounds={audioChoices.map(a => ({soundId: a.soundId, name: a.name}))}
                    bufferOf={id => (targetId ? bufferBySoundId(targetId, id) : null)}
                    from={making.from}
                    onDone={() => setMaking(null)}
                    onClose={() => setMaking(null)}
                />
            ) : null}

        {/* 上传用的隐藏文件框。格式跟老编辑器一致。 */}
        <input
            ref={filePick}
            type="file"
            accept="audio/mpeg,audio/mp3,audio/wav,audio/x-wav"
            multiple
            hidden
            onChange={e => {
                const chosen = [...(e.target.files ?? [])];
                e.target.value = '';
                void onUpload(chosen);
            }}
        />

        {/*
          * 导入 MIDI 用的文件框。
          *
          * 和上传音频分开：MIDI 进来是一份**乐谱**（能继续编的音符），
          * 音频进来是一段采样。两者混在一个框里，用户选错了只会得到
          * 一个"这不是那个"的空状态。
          */}
        <input
            ref={midiPick}
            type="file"
            accept=".mid,.midi,audio/midi,audio/x-midi"
            hidden
            onChange={e => {
                const file = e.target.files?.[0] ?? null;
                e.target.value = '';
                if (file) {
                    void onImportMidi(file);
                }
            }}
        />

        {recording && targetId && !fileMode ? (
            <RecordModal
                targetId={targetId}
                folder={listPlaceOf(targetId)}
                onClose={() => setRecording(false)}
            />
        ) : null}

        {picking ? (
            <LibraryPicker
                title={i18nT('选择一个声音')}
                items={SOUNDS}
                showThumbnails={false}
                onPick={onPickLibrary}
                onClose={() => setPicking(false)}
            />
        ) : null}

        {/*
          * 作品自己的资源库。落进列表**当时停着的**文件夹 —— 在「鼓组」里点添加，
          * 东西却出现在外面，是那种每次都要手动收拾一遍的小恼人。
          */}
        {pickingLibrary && targetId ? (
            <LibraryPick
                type="sound"
                targetId={targetId}
                folder={listPlaceOf(targetId)}
                onClose={() => setPickingLibrary(false)}
                onPicked={r => setJustAdded({index: r.index})}
            />
        ) : null}

        {sfDialog ? <SoundfontDialog onClose={() => setSfDialog(false)} /> : null}
        </>
    );

    /*
     * 第一级：声音库。
     *
     * 这个角色的所有声音摆在一页上，乐曲和采样混在一起但**看得出区别**：波形
     * 缩略图、类型图标、还没渲染的乐曲带一个「未渲染」标签。点一条是选中
     *（能试听、能改名），双击才进编辑器 —— 上一版点一下就进去了，于是"我只是
     * 想听听这条"这件事做不到。
     *
     * **列表页没有走带条、没有右栏、没有画布** —— 那些是编辑内容的工具，摆在
     * 资源列表上只会让人分不清自己在哪一层。列表自己那条播放条走的是
     * `audio/preview.ts`，和走带是两套东西。
     */
    if (!inEditor && !fileMode) {
        return (
            <div
                key="list"
                className={`s2 s2-shell is-list${navigated.current ? ` s2-page-in${navBack ? ' is-back' : ''}` : ''}`}
            >
                <SoundList
                    items={listItems}
                    targetId={targetId ?? undefined}
                    folders={folders}
                    bufferOf={bufferOf}
                    onOpen={openSound}
                    onDelete={onDeleteSound}
                    onRename={onRenameSound}
                    onMakeInstrument={index => setMaking({
                        from: targetId ? soundIdOf(targetId, index) : null
                    })}
                    onDuplicate={index => void onDuplicateSound(index)}
                    onMove={onMoveSound}
                    onRender={index => void onRenderIndex(index)}
                    onExport={(index, as) => void onExportIndex(index, as)}
                    onExportStems={index => void onExportStems(index)}
                    onNewFolder={onNewFolder}
                    onRenameFolder={onRenameFolder}
                    onMoveFolder={onMoveFolder}
                    onDeleteFolder={onDeleteFolder}
                    add={addActions}
                    onDropFiles={onDropFiles}
                    rendering={baking}
                    onDropLibrary={onDropLibrary}
                    onCopyFrom={onCopyFrom}
                    justAdded={justAdded}
                    onFork={onForkSound}
                    targetName={targetId ? targetName(targetId) : ''}
                />
                {overlays}

            </div>
        );
    }

    if (filePreview && fileSource) {
        return <div className="s2 s2-shell is-file-preview" data-file-id={fileSource.id}>
            <AudioFilePreview file={file} fileId={fileSource.id} revision={fileSource.revision}
                onRole={() => clearMediaSource('audio')} onEdit={() => { void setAudioMode('edit'); }} />
        </div>;
    }

    return (
        <div
            key="editor"
            data-file-id={fileMode ? fileSource?.id : undefined}
            data-media-external-revision={fileMode ? externalRevision : undefined}
            className={
                `s2 s2-shell${navigated.current ? ` s2-page-in${navBack ? ' is-back' : ''}` : ''}` +
                `${railOpen ? ' is-rail-open' : ''}`
            }
        >
            {/*
              * 返回声音库的路径。**贴边一条，一直在，最上面。**
              *
              * 上一版这个入口是左边浮岛里一个带 ▸ 的「声音列表」按钮 —— 那个
              * 形状在这套界面里从头到尾都是"展开一个折叠面板"的意思，于是"回上
              * 一层"这件事被藏成了"点开一个抽屉"。用户的原话是"点开工具栏下面的
              * 声音列表返回上级菜单是什么牛逼逻辑"。
              *
              * 现在它和列表页的面包屑在**同一个位置、同一种样子**：换层时这一条
              * 是屏幕上唯一不变的东西，切换才不像闪现到另一个地方。
              */}
            <div className="s2-crumb">
                <button
                    type="button"
                    className="s2-crumb-back"
                    title={fileMode ? i18nT('返回角色声音') : i18nT('返回声音库')}
                    onClick={fileMode ? () => clearMediaSource('audio') : backToList}
                >
                    <Icon name="back" size={14} />
                    {fileMode ? i18nT('返回角色声音') : i18nT('声音库')}
                </button>
                {/* 这条声音在哪个文件夹里，一层一段，点了直接回到那一层。草稿写的是它要去的地方。 */}
                {(fileMode ? '' : (draft.current ? draftFolder.current : (soundFolders[selected ?? -1] ?? '')))
                    .split(FOLDER_SEP)
                    .filter(Boolean)
                    .map((part, i, all) => (
                        <React.Fragment key={part + i}>
                            <span className="s2-crumb-sep">{'/'}</span>
                            <button
                                type="button"
                                className="s2-crumb-step"
                                onClick={() => {
                                    setListPlace(targetId, all.slice(0, i + 1).join(FOLDER_SEP));
                                    showList();
                                }}
                            >{part}</button>
                        </React.Fragment>
                    ))}
                <span className="s2-crumb-sep">{'/'}</span>
                <Icon name={KIND_ICON[currentKind]} size={13} className="s2-crumb-icon" />
                <span className="s2-crumb-now">
                    {fileMode ? file?.path : ((draft.current ? null : sounds.find(x => x.index === selected)?.name) ?? (draftName.current || i18nT('乐曲')))}
                    {fileMode && externalRevision > 0 ? <b role="status">{i18nT('文件已在别处更新；本地修改保留，保存将覆盖远端版本。')}</b> : null}
                </span>
                {fileMode && doc?.kind === 'sample' ? <button type="button" className="s2-crumb-back"
                    onClick={() => { void setAudioMode('preview'); }}>{i18nT('返回音频预览')}</button> : null}
            </div>

            <div className="s2-stage">
                <div className="s2-canvas-host">{stage}</div>
                {plusKey && !openMusicPlus ? (
                    <div className="s2-plus-workshop is-active">
                        <Gandi3MusicEditorPlus targetId={targetId} sessionKey={plusKey} />
                    </div>
                ) : null}

                {/*
                  * 波形 / 频谱的横向滚动条。
                  *
                  * 这两个共用同一个 `view`（采样帧），所以一条就够；乐曲那一档不画 ——
                  * 编曲台和卷帘各自带着自己的那条。
                  */}
                {!plusKey && (shape === 'wave' || shape === 'spectrum') && shown && docLength(shown) > 0 ? (
                    <HScroll
                        from={view.from}
                        to={view.to}
                        min={0}
                        max={docLength(shown)}
                        onPan={at => setView(prev => {
                            const total = docLength(shown);
                            const width = prev.to - prev.from;
                            const from = Math.max(0, Math.min(at, Math.max(0, total - width)));
                            return {from, to: from + width};
                        })}
                    />
                ) : null}

                {/*
                  * 音色库的加载条 / 降级提示。
                  *
                  * 只在「正在下」和「没下成」时出现，就绪之后自己消失 —— 一条常驻的
                  * "音色库正常"没有任何信息量。降级那条**必须**出现：拉不到音色库时
                  * 曲子仍然响（退回出厂采样），不说的话用户只会觉得"音色怎么变了"，
                  * 而这正是规格里写的"不许静默降级"。
                  */}
                {sf.status === 'loading' || sf.status === 'fallback' ? (
                    <div className={`s2-sf${sf.status === 'fallback' ? ' is-warn' : ''}`}>
                        <Icon name={sf.status === 'fallback' ? 'warn' : 'knob'} />
                        {sf.status === 'loading' ? (
                            <>
                                <span className="s2-sf-text">
                                    {i18nT('正在加载音色库 {name}', {name: sf.name})}
                                </span>
                                <span className="s2-sf-bar">
                                    <span
                                        className="s2-sf-fill"
                                        style={{width: `${Math.round(sf.progress * 100)}%`}}
                                    />
                                </span>
                                <span className="s2-sf-num">
                                    {sf.total
                                        ? `${(sf.loaded / 1048576).toFixed(1)} / ${(sf.total / 1048576).toFixed(1)} MB`
                                        : `${Math.round(sf.progress * 100)}%`}
                                </span>
                            </>
                        ) : (
                            <>
                                <span className="s2-sf-text">{sf.reason}</span>
                                <Btn size="sm" onClick={() => void loadSoundfont()}>{i18nT('重试')}</Btn>
                            </>
                        )}
                    </div>
                ) : null}

                {/*
                  * 工具条自己就是那个浮岛，这里不要再包一层 .s2-float。
                  *
                  * **速度 / 拍号 / 调号 / 量化这一组只在编谱形态给。**
                  *
                  * 一段采样没有小节，也没有调 —— 在波形页上摆着「4/4」和
                  * 「C大调」，一是没有意义，二是让人以为改了它们波形会跟着变。
                  * `TransportBar` 早就写着"不给 score 就一个都不画、读数按秒念"，
                  * 只是上一版无条件把 score 传了进去，于是每一页的工具栏长得
                  * 一模一样 —— 那正是"不管什么页面都是这个工具栏"。
                  */}
                {plusKey ? null : <TransportBar
                    state={tstate}
                    transport={transport.current}
                    hasDoc={!!doc}
                    onPlay={() => void transport.current?.play()}
                    onPause={() => transport.current?.pause()}
                    onStop={() => transport.current?.stop()}
                    onRecord={shape === 'score' ? onRecord : undefined}
                    onMetronome={on => transport.current?.setMetronome(on)}
                    onLoop={on => transport.current?.setLooping(on)}
                    {...(shape === 'score' ? {follow, onFollow: setFollowing} : {})}
                    {...(shape === 'score'
                        ? {score, onScoreChange: onScore, grid, onGrid: setGrid}
                        : {})}
                    toolsRef={setToolHost}
                    menuExtra={soundfontMenu}
                    canUndo={history?.canUndo ?? false}
                    canRedo={history?.canRedo ?? false}
                    onUndo={() => history?.undo()}
                    onRedo={() => history?.redo()}
                />}

                {/*
                  * 形态切换：**跟着这条声音是什么变**，切不过去的不画。
                  *
                  * 采样只有波形/频谱，乐曲多一个编谱，音色只有音色。第一版四个
                  * 常驻按钮，结果四分之三的时候点过去都是"这不是那个"的空状态。
                  */}
                {!plusKey && shapes.length > 1 ? (
                    <div className="s2-float is-shapes">
                        {shapes.map(s => (
                            <Btn
                                key={s.value}
                                icon={s.icon}
                                title={i18nT(s.label)}
                                on={shape === s.value}
                                onClick={() => setShape(s.value)}
                            />
                        ))}
                    </div>
                ) : null}

                {/*
                  * **左边那个浮岛没了。**
                  *
                  * 它以前装两样东西，两样都是别处已经有的：
                  *
                  *   - "现在在编哪条声音" —— 顶上那条面包屑就写着，一模一样；
                  *   - 一份轨道列表 —— 编曲台自己左边就有一排轨道头，名字、
                  *     乐器、M/S 全都重复，而且两份还各滚各的，对不上行。
                  *
                  * 一个界面里同一件事出现两遍，用户要先判断"这两个有什么区别"，
                  * 而答案是没有区别。所以留编曲台那一份（它和网格的行是对齐的，
                  * 这是这类界面存在的全部理由），把这个岛整个删掉。
                  *
                  * 音量和声像在右栏的检查器里；编曲台的轨道头上还内嵌了一条音量，
                  * 因为那是十次里有九次要动的那一个。
                  */}

                {/* 右栏：默认收起成一条图标带；Plus 页不显示原声音检查器。 */}
                {plusKey ? null : <div className="s2-rail-tabs">
                    {RAIL.map(p => {
                        if (!railShown(p.value)) {
                            return null;
                        }
                        return (
                            <button
                                key={p.value}
                                type="button"
                                title={i18nT(p.label)}
                                className={rail === p.value ? 's2-rail-tab is-on' : 's2-rail-tab'}
                                onClick={() => setRail(rail === p.value ? null : p.value)}
                            >
                                <Icon name={p.icon} size={15} />
                            </button>
                        );
                    })}
                </div>}

                {railOpen ? (
                    <div className="s2-rail">
                        <div className="s2-rail-head">
                            <span>{i18nT(RAIL.find(p => p.value === rail)?.label ?? '')}</span>
                            <Btn
                                className="s2-rail-close"
                                icon="close"
                                size="sm"
                                title={i18nT('收起')}
                                onClick={() => setRail(null)}
                            />
                        </div>
                        <div className="s2-rail-body">
                            {rail === 'props' ? (
                                <Inspector
                                    target={inspectorTarget}
                                    onTrack={onTrackPatch}
                                    onNotes={onNotesPatch}
                                    onTranspose={onTranspose}
                                    onClip={onClip}
                                    onEffects={onEffects}
                                    instruments={instrumentOptions}
                                    instrumentValue={instrumentValue}
                                    onInstrument={onTrackInstrument}
                                    /*
                                     * 只在真能打开时给这颗按钮。
                                     *
                                     * 出厂乐器和 GM 没有可调参数（`hasPatch`），
                                     * 已经在音色页上时再点一次也没有第二个地方可
                                     * 去 —— 两种情况都置灰并说明，别留一颗点了没
                                     * 反应的按钮。
                                     */
                                    onEditInstrument={
                                        tweakable && shape !== 'instrument'
                                            ? () => setShape('instrument')
                                            : undefined
                                    }
                                    editHint={
                                        shape === 'instrument'
                                            ? i18nT('音色面板已打开')
                                            : (tweakable
                                                ? undefined
                                                : i18nT('出厂乐器和 GM 音色基于采样，没有可调参数；')
                                                    + i18nT('切换为「合成器」或「自制采样」后可用'))
                                    }
                                />
                            ) : null}
                            {/*
                              * 和弦面板只在片段里给：编曲台上没有"插到哪儿"这回事，
                              * 按了却没地方落就是静默失败。
                              */}
                            {rail === 'chord' && score && keySig && editing ? (
                                <ChordPanel
                                    keySig={keySig}
                                    barBeats={barBeats}
                                    playhead={tstate.position}
                                    transport={transport.current}
                                    instrument={track?.instrument}
                                    onInsert={onInsertChord}
                                    scaleFollow={scaleFollow}
                                    onScaleFollow={setScaleFollow}
                                />
                            ) : null}
                            {rail === 'keys' ? (
                                <Keyboard
                                    instrument={track?.instrument}
                                    keySig={keySig}
                                    onNoteOn={onKeyNoteOn}
                                    onNoteOff={onKeyNoteOff}
                                />
                            ) : null}
                        </div>
                    </div>
                ) : null}

                {/*
                  * 存回声音：右下角一个主按钮，不占一整条底栏。
                  *
                  * 乐曲旁边多一个「导出 MIDI」：它和存回是两件事 —— 存回是把这首
                  * 曲子变成工程里的一条声音（渲染成音频），导出是把**音符**拿去
                  * 别的软件里接着编。
                  */}
                {doc && !plusKey ? (
                    <div
                        className="s2-save-row"
                        style={bottomInset ? {bottom: `calc(var(--s2-float) + ${bottomInset}px)`} : undefined}
                    >
                        {!fileMode && doc.kind === 'score' ? (
                            <Btn
                                icon="download"
                                size="lg"
                                title={i18nT('将音符导出为标准 MIDI 文件，可在其他软件中编辑')}
                                onClick={onExportMidi}
                            >{i18nT('导出 MIDI')}</Btn>
                        ) : null}
                        {/*
                          * 乐曲**一直在自动存**（乐谱进了 sb3），所以主按钮不是
                          * "保存"而是"渲染音频" —— 那才是还没做、而且要等的那件事。
                          * 采样和音色没有这一步，仍然是存回。
                          */}
                        {fileMode ? (
                            <Btn icon="save" variant="primary" size="lg" onClick={() => void saveFile()}>
                                {fileSaving ? i18nT('正在保存…') : i18nT('保存文件')}
                            </Btn>
                        ) : doc.kind === 'score' ? (
                            <Btn
                                icon="save"
                                variant="primary"
                                size="lg"
                                title={needsRender
                                    ? i18nT('乐曲的音符已保存在作品中，但尚未渲染为音频。如需在 Scratch 中播放，请先渲染。')
                                    : i18nT('重新渲染音频（修改音符后）')}
                                onClick={onRender}
                            >{needsRender ? i18nT('渲染音频') : i18nT('重新渲染')}</Btn>
                        ) : (
                            <Btn
                                icon="save"
                                variant="primary"
                                size="lg"
                                title={i18nT('将修改应用到当前声音并保存在作品中，不会下载文件')}
                                onClick={() => void onStore()}
                            >{i18nT('应用并保存修改')}</Btn>
                        )}
                    </div>
                ) : null}

                {progress ? (
                    <div className="s2-progress">
                        <span>{progress.label}</span>
                        <div className="s2-progress-bar">
                            <div
                                className="s2-progress-fill"
                                style={{width: `${Math.round(progress.value * 100)}%`}}
                            />
                        </div>
                        <span>{Math.round(progress.value * 100)} %</span>
                    </div>
                ) : null}

                {busy ? <div className="s2-loading">{i18nT('正在算…')}</div> : null}

                {overlays}
            </div>
        </div>
    );
};

export default SoundEditor;
