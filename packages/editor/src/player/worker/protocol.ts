import type {MountReleaseOptions} from '@/embed/types';
import type {ReleaseEvents} from '../types';

export interface Boot {
    canvas: OffscreenCanvas;
    data: ArrayBuffer;
    port: MessagePort;
    assetHost: string;
    trusted?: MountReleaseOptions['trustedRelease'];
}

export interface Monitor {
    token: number;
    label: string;
    value: string | string[];
    list?: {first: number; length: number};
    x: number;
    y: number;
    width: number;
    height: number;
    large: boolean;
    slider?: {min: number; max: number; step: number};
}

export interface Sound {
    id: number;
    length: number;
    sampleRate: number;
}

export interface TextField {
    selection?: {start: number; end: number; backwards: boolean; revision: number};
    token: number;
    multiline: boolean;
    value: string;
    placeholder: string;
    focused: boolean;
    left: number;
    top: number;
    width: number;
    height: number;
    fontSize: number;
    color: string;
    opacity: number;
}

export type Pointer = {type: 'pointer'; x: number; y: number; button: number; action: 'down' | 'up' | 'move' | 'cancel';
    /** 手指按的（不是鼠标）：输入系统不因此切到键鼠设备。 */
    touch?: boolean};
export type Command =
    | {type: 'start' | 'stop' | 'snapshot' | 'blur'}
    | {type: 'pause'; paused: boolean}
    | {type: 'mute'; muted: boolean}
    | {type: 'camera'; image: ImageBitmap}
    | {type: 'level'; value: number}
    | {type: 'key'; key: string; down: boolean; code?: string; keyCode?: number}
    | {type: 'joystick'; id: string; direction: number; distance: number}
    | Pointer
    | {type: 'wheel'; x: number; y: number}
    | {type: 'slider'; token: number; value: number}
    | {type: 'scroll'; token: number; first: number}
    | {type: 'answer'; token: number; value: string}
    | {type: 'edit'; token: number; value: string; focused: boolean; start: number; end: number;
        event: string; code?: string; composing?: boolean; revision?: number}
    | {type: 'resize'; width: number; height: number; dpr: number}
    | {type: 'visibility'; hidden: boolean}
    | {type: 'username'; username: string}
    | {type: 'config'; config: Record<string, unknown>}
    | {type: 'closePanel'; panel: 'leaderboard' | 'achievement'}
    | {type: 'raster'; id: number; image: ImageBitmap; resolution: number; x: number; y: number}
    | {type: 'decoded'; sound: Sound}
    | {type: 'ended'; voice: number};

export type AudioMessage =
    | {type: 'decode'; id: number; bytes: Uint8Array}
    | {type: 'play'; voice: number; sound: number; offset: number; volume: number; pan: number; rate: number;
        duration?: number; release?: number}
    | {type: 'effects'; voice: number; volume: number; pan: number; rate: number}
    | {type: 'silence'; voice: number};

export type Update =
    | AudioMessage
    | {type: 'extension'; id: string; port: MessagePort}
    | {type: 'mediaFrame'; port: MessagePort}
    | {type: 'domFrame'; id: string; port: MessagePort}
    | {type: 'capture'; device: 'camera' | 'microphone' | 'disableCamera' | 'received' | 'stop'}
    | {type: 'ready'; width: number; height: number; keys: Array<string | number>; config: Record<string, unknown>}
    | {type: 'size'; width: number; height: number}
    | {type: 'keys'; keys: Array<string | number>}
    | {type: 'state'; state: ReleaseEvents['state']; paused: boolean}
    | {type: 'greenFlag' | 'activity'}
    | ({type: 'progress'} & ReleaseEvents['progress'])
    | {type: 'error' | 'unsupported'; message: string}
    | {type: 'svg'; id: number; text: string}
    | {type: 'question'; token: number; question: string | null}
    | {type: 'monitors'; items: Monitor[]}
    | {type: 'fields'; items: TextField[]}
    | {type: 'snapshot'; image: Blob | null};

export type Send = (message: Update) => void;
export type Post = (command: Command, transfer?: Transferable[]) => void;
export const inRange = (value: number, min: number, max: number): boolean =>
    Number.isFinite(value) && value >= min && value <= max;
