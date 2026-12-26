/*
================================================================================
YUSHIFISHISH EXTJS
AUTHOR @FISHISHOUO
COPYRIGHT 2018-NOW YUSHIFISHISH FISHISHOUO ALL RIGHTS RESERVED
THANKS @Deepseek
A NEW MUSIC EDITOR FOR GANDI3
BETTER GANDI3 MUSIC EDITOR

Gandi3 API used:
  ctx.registerPanel / registerEntry / registerCommand / registerSettings
  ctx.settings.get / set, ctx.openPanel, api.lifecycle, api.commands
  api.assets.import(targetId, "sound", File)
  api.files.create / writeBytes / open
  api.notifications.success / error / warn / loading / confirm
  api.menus, api.targets, api.apiVersion

Missing / requested from the official editor:
  - read/write arrangement notes, clips and automation
  - read PCM of existing sound assets
  - stable plugin panel layout / fullscreen hooks
  - audio preview API for plugin instruments
  - official file picker / download helpers

YUSHIFISHISH! SUKI!! LOVE!!! >w<
================================================================================
GANDI3 EDITOR PLUS
================================================================================
*/
(function () {
'use strict';

/* GMW · 核心工具（不碰 DOM，方便在 node 里单测） */
const Core = (() => {
    const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
    let seq = 0;

    const clamp = (value, lo, hi) => Math.min(hi, Math.max(lo, value));

    const uid = prefix => {
        seq += 1;
        return (prefix || 'id') + '_' + seq.toString(36) + Math.random().toString(36).slice(2, 6);
    };

    const clone = value => JSON.parse(JSON.stringify(value));

    const mtof = midi => 440 * Math.pow(2, (midi - 69) / 12);

    const pc = midi => ((midi % 12) + 12) % 12;

    const midiName = midi => NOTE_NAMES[pc(midi)] + (Math.floor(midi / 12) - 1);

    const nameToMidi = text => {
        const m = /^([a-gA-G])([#b]?)(-?\d+)$/.exec(String(text == null ? '' : text).trim());
        if (!m) return null;
        const base = {c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11}[m[1].toLowerCase()];
        const acc = m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0;
        return (parseInt(m[3], 10) + 1) * 12 + base + acc;
    };

    const mulberry32 = seed => {
        let a = seed >>> 0;
        return () => {
            a = (a + 0x6d2b79f5) >>> 0;
            let t = a;
            t = Math.imul(t ^ (t >>> 15), t | 1);
            t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    };

    const beatToTime = (beat, bpm) => beat * 60 / bpm;

    const timeToBeat = (seconds, bpm) => seconds * bpm / 60;

    const formatBeat = (beat, beatsPerBar) => {
        const bpb = beatsPerBar || 4;
        const bar = Math.floor(beat / bpb) + 1;
        const rest = beat - (bar - 1) * bpb;
        const text = rest.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
        return bar + '.' + (text || '0');
    };

    const formatDuration = totalSeconds => {
        const s = Math.max(0, totalSeconds);
        const m = Math.floor(s / 60);
        const r = s - m * 60;
        return m + ':' + (r < 10 ? '0' : '') + r.toFixed(1);
    };

    const stableSortBy = (list, key) => list
        .map((item, index) => ({item, index, k: key(item)}))
        .sort((a, b) => (a.k - b.k) || (a.index - b.index))
        .map(w => w.item);

    return {
        NOTE_NAMES, clamp, uid, clone, mtof, pc, midiName, nameToMidi,
        mulberry32, beatToTime, timeToBeat, formatBeat, formatDuration, stableSortBy
    };
})();


/* GMW · 乐理：音阶、和弦、级数、声部进行、进行库 */
const Theory = (() => {
    const SCALES = {
        major: {name: '大调', steps: [0, 2, 4, 5, 7, 9, 11]},
        minor: {name: '自然小调', steps: [0, 2, 3, 5, 7, 8, 10]},
        harmonicMinor: {name: '和声小调', steps: [0, 2, 3, 5, 7, 8, 11]},
        dorian: {name: '多利亚', steps: [0, 2, 3, 5, 7, 9, 10]},
        phrygian: {name: '弗里几亚', steps: [0, 1, 3, 5, 7, 8, 10]},
        lydian: {name: '利底亚', steps: [0, 2, 4, 6, 7, 9, 11]},
        mixolydian: {name: '混合利底亚', steps: [0, 2, 4, 5, 7, 9, 10]},
        pentatonicMajor: {name: '五声宫调', steps: [0, 2, 4, 7, 9]},
        pentatonicMinor: {name: '五声羽调', steps: [0, 3, 5, 7, 10]},
        blues: {name: '蓝调', steps: [0, 3, 5, 6, 7, 10]}
    };

    const CHORD_TYPES = {
        maj: {symbol: '', name: '大三和弦', steps: [0, 4, 7]},
        min: {symbol: 'm', name: '小三和弦', steps: [0, 3, 7]},
        dim: {symbol: 'dim', name: '减三和弦', steps: [0, 3, 6]},
        aug: {symbol: 'aug', name: '增三和弦', steps: [0, 4, 8]},
        sus2: {symbol: 'sus2', name: '挂二和弦', steps: [0, 2, 7]},
        sus4: {symbol: 'sus4', name: '挂四和弦', steps: [0, 5, 7]},
        five: {symbol: '5', name: '强力和弦', steps: [0, 7]},
        maj7: {symbol: 'maj7', name: '大七和弦', steps: [0, 4, 7, 11]},
        m7: {symbol: 'm7', name: '小七和弦', steps: [0, 3, 7, 10]},
        dom7: {symbol: '7', name: '属七和弦', steps: [0, 4, 7, 10]},
        m7b5: {symbol: 'm7b5', name: '半减七和弦', steps: [0, 3, 6, 10]},
        dim7: {symbol: 'dim7', name: '减七和弦', steps: [0, 3, 6, 9]},
        six: {symbol: '6', name: '大六和弦', steps: [0, 4, 7, 9]},
        m6: {symbol: 'm6', name: '小六和弦', steps: [0, 3, 7, 9]},
        add9: {symbol: 'add9', name: '加九和弦', steps: [0, 4, 7, 14]},
        nine: {symbol: '9', name: '属九和弦', steps: [0, 4, 7, 10, 14]},
        m9: {symbol: 'm9', name: '小九和弦', steps: [0, 3, 7, 10, 14]}
    };

    const TRIAD_BY_INTERVALS = {
        '4,7': 'maj', '3,7': 'min', '3,6': 'dim', '4,8': 'aug',
        '2,7': 'sus2', '5,7': 'sus4', '7,12': 'five'
    };

    const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];

    const scaleOf = mode => SCALES[mode] || SCALES.major;

    const inScale = (pitch, keyRoot, mode) => {
        const steps = scaleOf(mode).steps;
        return steps.indexOf(Core.pc(pitch - keyRoot)) >= 0;
    };

    const nearestScalePitch = (pitch, keyRoot, mode) => {
        for (let d = 0; d <= 6; d += 1) {
            if (inScale(pitch - d, keyRoot, mode)) return pitch - d;
            if (inScale(pitch + d, keyRoot, mode)) return pitch + d;
        }
        return pitch;
    };

    const triad = (keyRoot, mode, degree) => {
        const steps = scaleOf(mode).steps;
        const n = steps.length;
        const d = ((degree % n) + n) % n;
        const rootOffset = steps[d];
        const thirdOffset = steps[(d + 2) % n] + (d + 2 >= n ? 12 : 0);
        const fifthOffset = steps[(d + 4) % n] + (d + 4 >= n ? 12 : 0);
        const key = (thirdOffset - rootOffset) + ',' + (fifthOffset - rootOffset);
        const type = TRIAD_BY_INTERVALS[key] || 'maj';
        const num = ROMAN[d % 7] || String(d + 1);
        const roman = type === 'min' ? num.toLowerCase()
            : type === 'dim' ? num.toLowerCase() + '°'
                : type === 'aug' ? num + '+'
                    : num;
        return {degree: d, rootPc: Core.pc(keyRoot + rootOffset), type, roman};
    };

    const chordPitches = (rootPc, typeId, octave, options) => {
        const type = CHORD_TYPES[typeId] || CHORD_TYPES.maj;
        let steps = type.steps.slice();
        if (options && options.seventh && steps.length === 3) {
            const seventh = typeId === 'maj' ? 'maj7' : typeId === 'min' ? 'm7' : typeId === 'dim' ? 'm7b5' : null;
            if (seventh) steps = CHORD_TYPES[seventh].steps.slice();
        }
        if (options && options.ninth && steps.length >= 3) steps = steps.concat([14]);
        const base = 12 * ((octave == null ? 4 : octave) + 1) + Core.pc(rootPc);
        return steps.map(step => base + step);
    };

    const voiceLead = (previous, next) => {
        if (!previous || !previous.length || !next || !next.length) return next.slice();
        const prevSorted = previous.slice().sort((a, b) => a - b);
        const rotations = [];
        for (let shift = -12; shift <= 12; shift += 12) {
            for (let inv = 0; inv < next.length; inv += 1) {
                const cand = next.map((pitch, i) => pitch + shift + (i < inv ? 12 : 0));
                rotations.push(cand);
            }
        }
        let best = rotations[0];
        let bestScore = Infinity;
        rotations.forEach(cand => {
            const sorted = cand.slice().sort((a, b) => a - b);
            let score = 0;
            for (let i = 0; i < sorted.length; i += 1) {
                score += Math.abs(sorted[i] - (prevSorted[i] == null ? sorted[i] : prevSorted[i]));
            }
            const mean = sorted.reduce((a, b) => a + b, 0) / sorted.length;
            score += Math.abs(mean - 60) * 0.6;
            if (score < bestScore) {
                bestScore = score;
                best = cand;
            }
        });
        return best.slice().sort((a, b) => a - b);
    };

    const chordName = (rootPc, typeId) => {
        const type = CHORD_TYPES[typeId] || CHORD_TYPES.maj;
        return Core.NOTE_NAMES[Core.pc(rootPc)] + type.symbol;
    };

    const detectChord = pitches => {
        const pcs = [];
        pitches.slice().sort((a, b) => a - b).forEach(p => {
            if (pcs.indexOf(Core.pc(p)) < 0) pcs.push(Core.pc(p));
        });
        if (pcs.length < 3) return null;
        const bass = Core.pc(pitches.slice().sort((a, b) => a - b)[0]);
        let best = null;
        for (let root = 0; root < 12; root += 1) {
            const intervals = pcs.map(p => Core.pc(p - root)).sort((a, b) => a - b);
            Object.keys(CHORD_TYPES).forEach(typeId => {
                const steps = CHORD_TYPES[typeId].steps.map(s => s % 12);
                const uniq = steps.filter((s, i) => steps.indexOf(s) === i).sort((a, b) => a - b);
                if (uniq.length !== intervals.length) return;
                if (uniq.join(',') !== intervals.join(',')) return;
                const score = 100 - Math.abs(steps.length - intervals.length) * 10 + (root === bass ? 5 : 0);
                if (!best || score > best.score) {
                    best = {
                        score,
                        name: Core.NOTE_NAMES[root] + CHORD_TYPES[typeId].symbol + (root === bass ? '' : '/' + Core.NOTE_NAMES[bass]),
                        rootPc: root,
                        type: typeId
                    };
                }
            });
        }
        return best;
    };

    const PROGRESSIONS = [
        {id: 'pop', name: '流行 I–V–vi–IV', degrees: [0, 4, 5, 3]},
        {id: 'canon', name: '卡农 I–V–vi–iii–IV–I–IV–V', degrees: [0, 4, 5, 2, 3, 0, 3, 4]},
        {id: 'fifties', name: '50 年代 I–vi–IV–V', degrees: [0, 5, 3, 4]},
        {id: 'epic', name: '史诗 vi–IV–I–V', degrees: [5, 3, 0, 4]},
        {id: 'minorEpic', name: '小调 i–VI–III–VII', degrees: [0, 5, 2, 6], mode: 'minor'},
        {id: 'jazz', name: '爵士 ii–V–I', degrees: [1, 4, 0], seventh: true},
        {id: 'blues', name: '蓝调 12 小节', degrees: [0, 0, 0, 0, 3, 3, 0, 0, 4, 3, 0, 4], seventh: true},
        {id: 'ballad', name: '抒情 I–iii–vi–V', degrees: [0, 2, 5, 4]},
        {id: 'descend', name: '下行 I–V–vi–iii–IV–I–ii–V', degrees: [0, 4, 5, 2, 3, 0, 1, 4]}
    ];

    const buildProgression = (keyRoot, mode, degrees, options) => {
        const opts = options || {};
        const chords = [];
        let prev = null;
        degrees.forEach(degree => {
            const base = triad(keyRoot, mode, degree);
            const pitches = chordPitches(base.rootPc, base.type, opts.octave == null ? 4 : opts.octave,
                {seventh: !!opts.seventh});
            const led = voiceLead(prev, pitches);
            prev = led;
            chords.push({
                degree: base.degree, rootPc: base.rootPc, type: base.type, roman: base.roman,
                pitches: led, name: chordName(base.rootPc, base.type)
            });
        });
        return chords;
    };

    return {
        SCALES, CHORD_TYPES, PROGRESSIONS, ROMAN, scaleOf, inScale, nearestScalePitch,
        triad, chordPitches, voiceLead, chordName, detectChord, buildProgression
    };
})();


/* GMW · 工程模型：轨道、音符、编辑操作、生成器、撤销 */
const Model = (() => {
    const COLORS = ['#4ea1ff', '#ff7a59', '#41d1a7', '#c084fc', '#ffd166', '#ff6b9d', '#7dd3fc', '#a3e635'];
    const safeColor = (value, fallback) => /^#[0-9a-fA-F]{3,8}$/.test(String(value || '')) ? value : fallback;

    const DRUM_NAMES = {
        35: '底鼓2', 36: '底鼓', 37: '边击', 38: '军鼓', 39: '拍手', 40: '军鼓2',
        41: '地通鼓', 42: '闭镲', 43: '低通鼓', 44: '踏镲', 45: '中通鼓', 46: '开镲',
        47: '中通鼓2', 48: '高通鼓', 49: '吊镲', 50: '高通鼓2', 51: '叮叮镲'
    };

    const DRUM_LAYOUT = [
        {pitch: 36, key: 'kick'}, {pitch: 38, key: 'snare'}, {pitch: 39, key: 'clap'},
        {pitch: 42, key: 'hat'}, {pitch: 44, key: 'pedalHat'}, {pitch: 46, key: 'openHat'},
        {pitch: 41, key: 'tomLow'}, {pitch: 45, key: 'tomMid'}, {pitch: 48, key: 'tomHigh'},
        {pitch: 49, key: 'crash'}
    ];

    const DRUM_STYLES = {
        pop: {
            name: '流行', kick: 'x..x..x.x..x..x.', snare: '....x.......x...',
            hat: 'x.x.x.x.x.x.x.x.', openHat: '', clap: ''
        },
        rock: {
            name: '摇滚', kick: 'x.....x.x.....x.', snare: '....x.......x...',
            hat: 'x.x.x.x.x.x.x.x.', openHat: '..............x.', clap: ''
        },
        edm: {
            name: '电子', kick: 'x...x...x...x...', snare: '',
            hat: '..x...x...x...x.', openHat: '....x.......x...', clap: '....x.......x...'
        },
        hiphop: {
            name: '嘻哈', kick: 'x..x..x...x..x..', snare: '....x.......x...',
            hat: 'x.xxx.xxx.xxx.xx', openHat: '', clap: '....x.......x...'
        },
        ballad: {
            name: '抒情', kick: 'x.......x.......', snare: '....x.......x...',
            hat: '..x...x...x...x.', openHat: '', clap: ''
        },
        funk: {
            name: '放克', kick: 'x..x..x.x.x..x..', snare: '....x..x....x..x',
            hat: 'xxxxxxxxxxxxxxxx', openHat: '......x.......x.', clap: ''
        }
    };

    const DRUM_PITCH = {kick: 36, snare: 38, clap: 39, hat: 42, pedalHat: 44, openHat: 46, tomLow: 41, tomMid: 45, tomHigh: 48, crash: 49};

    const BASS_STYLES = {
        pulse: 'root 四分音符',
        eighths: '根音八分',
        octave: '八度跳跃',
        walk: '行走贝斯',
        sync: '切分'
    };


    const FX_TYPES = {
        filter: {
            name: '滤波', cat: '滤波',
            params: {mode: 'lowpass', freq: 18000, q: 0.6, slope: 12},
            knobs: [
                {key: 'freq', label: '频率', min: 40, max: 18000, step: 10, fmt: 'freq'},
                {key: 'q', label: '共振', min: 0.1, max: 24, step: 0.1, fmt: 'num1'}
            ],
            choices: [
                {key: 'mode', options: [['lowpass', '低通'], ['bandpass', '带通'], ['highpass', '高通']]},
                {key: 'slope', label: '斜率', options: [[12, '12 dB'], [24, '24 dB'], [48, '48 dB']]}
            ]
        },
        comb: {
            name: '梳状', cat: '滤波',
            params: {time: 0.008, feedback: 0.55, mix: 0.4},
            knobs: [
                {key: 'time', label: '间隔', min: 0.001, max: 0.05, step: 0.001, fmt: 'ms'},
                {key: 'feedback', label: '反馈', min: 0, max: 0.9, step: 0.01, fmt: 'pct'},
                {key: 'mix', label: '干湿', min: 0, max: 1, step: 0.01, fmt: 'pct'}
            ]
        },
        eq8: {
            name: '八段均衡', cat: '滤波',
            params: {b60: 0, b150: 0, b400: 0, b1k: 0, b25k: 0, b6k: 0, b12k: 0, b16k: 0},
            knobs: [
                {key: 'b60', label: '60', min: -12, max: 12, step: 0.5, fmt: 'db'},
                {key: 'b150', label: '150', min: -12, max: 12, step: 0.5, fmt: 'db'},
                {key: 'b400', label: '400', min: -12, max: 12, step: 0.5, fmt: 'db'},
                {key: 'b1k', label: '1k', min: -12, max: 12, step: 0.5, fmt: 'db'},
                {key: 'b25k', label: '2.5k', min: -12, max: 12, step: 0.5, fmt: 'db'},
                {key: 'b6k', label: '6k', min: -12, max: 12, step: 0.5, fmt: 'db'},
                {key: 'b12k', label: '12k', min: -12, max: 12, step: 0.5, fmt: 'db'},
                {key: 'b16k', label: '16k', min: -12, max: 12, step: 0.5, fmt: 'db'}
            ]
        },
        comp: {
            name: '压缩', cat: '动态',
            params: {threshold: -18, ratio: 4, attack: 0.01, release: 0.2, gain: 0},
            knobs: [
                {key: 'threshold', label: '阈值', min: -60, max: 0, step: 0.5, fmt: 'db'},
                {key: 'ratio', label: '压缩比', min: 1, max: 20, step: 0.5, fmt: 'ratio'},
                {key: 'attack', label: '起音', min: 0.001, max: 0.3, step: 0.001, fmt: 'sec'},
                {key: 'release', label: '释放', min: 0.02, max: 1, step: 0.01, fmt: 'sec'},
                {key: 'gain', label: '补偿', min: -12, max: 18, step: 0.5, fmt: 'db'}
            ]
        },
        limiter: {
            name: '限幅', cat: '动态',
            params: {threshold: -1.5, release: 0.12, gain: 0},
            knobs: [
                {key: 'threshold', label: '阈值', min: -40, max: 0, step: 0.5, fmt: 'db'},
                {key: 'release', label: '释放', min: 0.02, max: 1, step: 0.01, fmt: 'sec'},
                {key: 'gain', label: '补偿', min: -12, max: 18, step: 0.5, fmt: 'db'}
            ]
        },
        multiband: {
            name: '三段压缩', cat: '动态',
            params: {low: -18, mid: -18, high: -18, ratio: 3},
            knobs: [
                {key: 'low', label: '低频', min: -60, max: 0, step: 0.5, fmt: 'db'},
                {key: 'mid', label: '中频', min: -60, max: 0, step: 0.5, fmt: 'db'},
                {key: 'high', label: '高频', min: -60, max: 0, step: 0.5, fmt: 'db'},
                {key: 'ratio', label: '压缩比', min: 1, max: 20, step: 0.5, fmt: 'ratio'}
            ]
        },
        drive: {
            name: '失真', cat: '失真',
            params: {drive: 6, tone: 4200, mix: 0.7},
            knobs: [
                {key: 'drive', label: '驱动', min: 1, max: 40, step: 0.5, fmt: 'num1'},
                {key: 'tone', label: '音色', min: 300, max: 14000, step: 10, fmt: 'freq'},
                {key: 'mix', label: '干湿', min: 0, max: 1, step: 0.01, fmt: 'pct'}
            ]
        },
        chorus: {
            name: '合唱', cat: '调制',
            params: {rate: 0.8, depth: 0.004, mix: 0.35},
            knobs: [
                {key: 'rate', label: '速率', min: 0.05, max: 8, step: 0.05, fmt: 'hz'},
                {key: 'depth', label: '深度', min: 0.0004, max: 0.02, step: 0.0002, fmt: 'ms'},
                {key: 'mix', label: '干湿', min: 0, max: 1, step: 0.01, fmt: 'pct'}
            ]
        },
        flanger: {
            name: '镶边', cat: '调制',
            params: {rate: 0.25, depth: 0.003, feedback: 0.45, mix: 0.45},
            knobs: [
                {key: 'rate', label: '速率', min: 0.02, max: 5, step: 0.02, fmt: 'hz'},
                {key: 'depth', label: '深度', min: 0.0003, max: 0.008, step: 0.0001, fmt: 'ms'},
                {key: 'feedback', label: '反馈', min: 0, max: 0.9, step: 0.01, fmt: 'pct'},
                {key: 'mix', label: '干湿', min: 0, max: 1, step: 0.01, fmt: 'pct'}
            ]
        },
        phaser: {
            name: '相位', cat: '调制',
            params: {rate: 0.4, depth: 0.7, feedback: 0.25, mix: 0.5},
            knobs: [
                {key: 'rate', label: '速率', min: 0.02, max: 6, step: 0.02, fmt: 'hz'},
                {key: 'depth', label: '深度', min: 0, max: 1, step: 0.01, fmt: 'pct'},
                {key: 'feedback', label: '反馈', min: 0, max: 0.85, step: 0.01, fmt: 'pct'},
                {key: 'mix', label: '干湿', min: 0, max: 1, step: 0.01, fmt: 'pct'}
            ]
        },
        tremolo: {
            name: '颤音', cat: '调制',
            params: {rate: 5, depth: 0.6},
            knobs: [
                {key: 'rate', label: '速率', min: 0.1, max: 20, step: 0.1, fmt: 'hz'},
                {key: 'depth', label: '深度', min: 0, max: 1, step: 0.01, fmt: 'pct'}
            ]
        },
        gate: {
            name: '节奏闸门', cat: '节拍',
            params: {div: 0.25, depth: 1},
            knobs: [{key: 'depth', label: '深度', min: 0, max: 1, step: 0.01, fmt: 'pct'}],
            choices: [{key: 'div', label: '步长', options: [[1, '1/4'], [0.5, '1/8'], [0.25, '1/16']]}]
        },
        pump: {
            name: '泵感', cat: '节拍',
            params: {div: 1, depth: 0.6},
            knobs: [{key: 'depth', label: '深度', min: 0, max: 1, step: 0.01, fmt: 'pct'}],
            choices: [{key: 'div', label: '周期', options: [[2, '2 拍'], [1, '1 拍'], [0.5, '1/2 拍']]}]
        },
        delay: {
            name: '延迟', cat: '空间',
            params: {time: 0.3, feedback: 0.32, mix: 0.22},
            knobs: [
                {key: 'time', label: '时间', min: 0.02, max: 1.5, step: 0.01, fmt: 'ms'},
                {key: 'feedback', label: '反馈', min: 0, max: 0.9, step: 0.01, fmt: 'pct'},
                {key: 'mix', label: '干湿', min: 0, max: 1, step: 0.01, fmt: 'pct'}
            ]
        },
        pingpong: {
            name: '乒乓延迟', cat: '空间',
            params: {time: 0.25, feedback: 0.35, mix: 0.3},
            knobs: [
                {key: 'time', label: '时间', min: 0.05, max: 1.2, step: 0.01, fmt: 'ms'},
                {key: 'feedback', label: '反馈', min: 0, max: 0.85, step: 0.01, fmt: 'pct'},
                {key: 'mix', label: '干湿', min: 0, max: 1, step: 0.01, fmt: 'pct'}
            ]
        },
        reverb: {
            name: '混响', cat: '空间',
            params: {size: 1.8, damp: 0.4, mix: 0.3},
            knobs: [
                {key: 'size', label: '空间', min: 0.3, max: 4.5, step: 0.1, fmt: 'sec'},
                {key: 'damp', label: '高频吸收', min: 0, max: 1, step: 0.01, fmt: 'pct'},
                {key: 'mix', label: '干湿', min: 0, max: 1, step: 0.01, fmt: 'pct'}
            ]
        },
        width: {
            name: '立体声宽度', cat: '空间',
            params: {width: 1.4},
            knobs: [{key: 'width', label: '宽度', min: 0, max: 2.5, step: 0.05, fmt: 'num1'}]
        }
    };

    const defineFx = (id, name, cat, instruments, knobs) => {
        const params = {};
        FX_TYPES[id] = {name, cat, instruments, params, knobs: knobs.map(([key, label, min, max, step, fmt, initial]) => {
            params[key] = initial;
            return {key, label, min, max, step, fmt};
        })};
    };
    const mixKnob = ['mix', '干湿', 0, 1, 0.01, 'pct', 0.32];
    const rateKnob = ['rate', '速度', 0.05, 8, 0.05, 'hz', 0.45];
    const depthKnob = ['depth', '深度', 0, 1, 0.01, 'pct', 0.65];
    defineFx('focusEQ', '定点均衡', '滤波', null, [
        ['freq', '中心', 35, 16000, 5, 'freq', 2400], ['q', '锐度', 0.2, 16, 0.1, 'num1', 1.5], ['gain', '增益', -24, 12, 0.5, 'db', -3]]);
    defineFx('tiltEQ', '冷暖平衡', '滤波', null, [
        ['freq', '支点', 150, 4500, 10, 'freq', 900], ['tilt', '明亮度', -9, 9, 0.5, 'db', 2]]);
    defineFx('cleanBand', '频带清理', '滤波', null, [
        ['low', '切低', 20, 600, 5, 'freq', 65], ['high', '切高', 1000, 20000, 50, 'freq', 15500]]);
    defineFx('tapeEcho', '暗色磁带回声', '空间', null, [
        ['beats', '拍数', 0.125, 2, 0.125, 'num1', 0.75], ['feedback', '回授', 0, 0.82, 0.01, 'pct', 0.45], ['tone', '衰减频率', 500, 12000, 50, 'freq', 3600], mixKnob]);
    defineFx('wander', '声像游移', '调制', null, [rateKnob, depthKnob]);
    defineFx('drift', '慢速漂移', '调制', null, [rateKnob, ['depth', '摆幅', 0, 0.004, 0.0001, 'ms', 0.0015], mixKnob]);
    defineFx('cabinet', '吉他箱体', '吉他专用', ['guitar'], [
        ['drive', '推力', 1, 16, 0.1, 'num1', 3], ['body', '箱体', 100, 500, 5, 'freq', 230], ['tone', '高切', 1800, 8500, 50, 'freq', 4400], mixKnob]);
    defineFx('bassGlow', '低音谐波', '贝斯专用', ['bass','sub'], [
        ['freq', '分频', 60, 400, 5, 'freq', 160], ['drive', '激励', 1, 12, 0.1, 'num1', 4], mixKnob]);
    defineFx('drumCrush', '鼓组并行压缩', '鼓组专用', ['kit','808kit','909kit','studio','live'], [
        ['threshold', '阈值', -45, -6, 0.5, 'db', -26], ['attack', '起音', 0.001, 0.06, 0.001, 'ms', 0.018], ['release', '释放', 0.03, 0.6, 0.01, 'ms', 0.12], mixKnob]);
    defineFx('pianoBody', '琴箱共鸣', '钢琴专用', ['piano'], [
        ['freq', '共鸣', 100, 600, 5, 'freq', 260], ['body', '厚度', -6, 9, 0.5, 'db', 3], ['hammer', '击弦', -9, 9, 0.5, 'db', 2]]);

    const acceptsFx = (type, track) => {
        if (!Object.prototype.hasOwnProperty.call(FX_TYPES, type)) return false;
        const allowed = FX_TYPES[type].instruments;
        return !allowed || !!(track && ['keyboard', 'drum'].includes(trackType(track)) && allowed.includes(track.inst));
    };

    const createFx = (type, params) => {
        const spec = FX_TYPES[type] || FX_TYPES.filter;
        return {
            id: Core.uid('fx'),
            type: FX_TYPES[type] ? type : 'filter',
            on: true,
            params: Object.assign({}, spec.params, params || {})
        };
    };

    const defaultFx = () => [createFx('filter'), createFx('limiter')];

    const normalizeFxList = (raw, fallback) => {
        const list = Array.isArray(raw) ? raw : (fallback || []);
        return list.slice(0, 8).map(item => {
            const fx = createFx(item && item.type, item && item.params);
            if (typeof item?.id === 'string' && item.id && !item.id.includes(':')) fx.id = item.id;
            fx.on = !(item && item.on === false);
            Object.keys(fx.params).forEach(key => {
                const value = item && item.params ? Number(item.params[key]) : NaN;
                if (isFinite(value)) fx.params[key] = value;
            });
            return fx;
        });
    };

    const DRUM_INST_IDS = ['kit', '808kit', '909kit', 'studio', 'live'];
    const inferTrackType = opts => {
        if (['keyboard', 'drum', 'effect', 'audio'].indexOf(opts.type) >= 0) return opts.type;
        return DRUM_INST_IDS.indexOf(opts.inst) >= 0 ? 'drum' : 'keyboard';
    };
    const createTrack = (options) => {
        const opts = options || {};
        const id = opts.id || Core.uid('trk');
        const type = inferTrackType(opts);
        return {
            id,
            type,
            routeTo: typeof opts.routeTo === 'string' && opts.routeTo ? opts.routeTo : 'master',
            sends: Array.isArray(opts.sends) ? opts.sends : [],
            channelId: opts.channelId || id,
            name: opts.name || '新轨道',
            color: safeColor(opts.color, COLORS[0]),
            inst: opts.inst || 'piano',
            vol: opts.vol == null ? 0.8 : opts.vol,
            pan: opts.pan == null ? 0 : opts.pan,
            mute: !!opts.mute,
            solo: false,
            eq: {low: 0, mid: 0, high: 0},
            send: opts.send == null ? 0.12 : opts.send,
            sendOn: opts.sendOn !== false,
            fx: opts.fx || defaultFx(),
            tone: opts.tone || null,
            automation: [],
            audio: [],
            ccLinks: [],
            drumPads: [],
            drumSamples: {},
            clipCuts: [],
            clipLoops: [],
            clipRegions: [],
            notes: []
        };
    };

    const createProject = (options) => {
        const opts = options || {};
        return {
            version: 1,
            title: opts.title || '未命名工程',
            author: opts.author || '',
            createdAt: opts.createdAt || Date.now(),
            lastSavedAt: 0,
            bpm: opts.bpm || 120,
            beatsPerBar: opts.beatsPerBar || 4,
            bars: opts.bars || 16,
            key: {root: opts.root == null ? 0 : opts.root, mode: opts.mode || 'major'},
            viz: [],
            master: {vol: 0.85, pan: 0, fx: []},
            tracks: []
        };
    };

    const totalBeats = project => project.bars * project.beatsPerBar;

    const trackById = (project, id) => project.tracks.filter(t => t.id === id)[0] || null;

    const addTrack = (project, options) => {
        const used = project.tracks.length;
        const track = createTrack(Object.assign({
            name: '轨道 ' + (used + 1),
            color: COLORS[used % COLORS.length]
        }, options || {}));
        project.tracks.push(track);
        ensureEffectVolumeAutomation(project, track);
        return track;
    };

    const removeTrack = (project, trackId) => {
        const index = project.tracks.findIndex(t => t.id === trackId);
        if (index < 0) return false;
        project.tracks.splice(index, 1);
        // 故意不自动清理其他轨道的 routeTo / sends：让失效引用显示为 disconnected。
        return true;
    };

    const ensureTrack = (project, predicate, options) => {
        const found = project.tracks.filter(predicate)[0];
        return found || addTrack(project, options);
    };

    const makeNote = (pitch, start, dur, vel) => ({
        id: Core.uid('n'),
        pitch: Math.round(pitch),
        start: Math.max(0, start),
        dur: Math.max(0.03125, dur),
        vel: vel == null ? 0.8 : Core.clamp(vel, 0.05, 1)
    });

    const createAudioClip = (options) => {
        const opts = options || {};
        const gain = opts.gain == null ? 1 : Number(opts.gain);
        return {
            id: Core.uid('ac'),
            sampleId: opts.sampleId || '',
            name: String(opts.name || '音频').slice(0, 60),
            start: Math.max(0, Number(opts.start) || 0),
            dur: Core.clamp(Number(opts.dur) || 1, 0.05, 600),
            offset: Core.clamp(Number(opts.offset) || 0, 0, 3600),
            gain: Core.clamp(Number.isFinite(gain) ? gain : 1, 0, 2),
            pitch: Core.clamp(Number(opts.pitch) || 0, -24, 24),
            speed: Core.clamp(Number(opts.speed) || 1, 0.25, 4),
            reverse: !!opts.reverse,
            peaks: (opts.peaks || []).slice(0, 512).map(value => Core.clamp(Number(value) || 0, 0, 1))
        };
    };

    const addAudioClip = (track, options) => {
        if (!Array.isArray(track.audio)) track.audio = [];
        const clip = createAudioClip(options);
        track.audio.push(clip);
        return clip;
    };

    const addNote = (track, pitch, start, dur, vel) => {
        const note = makeNote(pitch, start, dur, vel);
        track.notes.push(note);
        return note;
    };

    const removeNotes = (track, ids) => {
        const set = ids instanceof Set ? ids : new Set(ids);
        const before = track.notes.length;
        track.notes = track.notes.filter(n => !set.has(n.id));
        return before - track.notes.length;
    };

    const notesInRange = (track, fromBeat, toBeat) => track.notes
        .filter(n => n.start < toBeat && n.start + n.dur > fromBeat);


    const quantizeNotes = (notes, grid, strength) => {
        const g = grid > 0 ? grid : 0.25;
        const s = strength == null ? 1 : Core.clamp(strength, 0, 1);
        notes.forEach(note => {
            const target = Math.round(note.start / g) * g;
            note.start = Math.max(0, note.start + (target - note.start) * s);
        });
        return notes;
    };

    const swingNotes = (notes, grid, amount) => {
        const g = grid > 0 ? grid : 1;
        const a = Core.clamp(amount, 0, 0.9);
        notes.forEach(note => {
            const pos = note.start / g;
            const frac = pos - Math.floor(pos);
            if (frac <= 0.25 || frac >= 0.75) return;
            const weight = 1 - Math.abs(frac - 0.5) * 2;
            note.start += g * (a / 6) * weight;
        });
        return notes;
    };

    const humanizeNotes = (notes, timing, velAmount, rng) => {
        const rand = rng || Math.random;
        const t = timing == null ? 0.02 : timing;
        const v = velAmount == null ? 0.12 : velAmount;
        notes.forEach(note => {
            note.start = Math.max(0, note.start + (rand() * 2 - 1) * t);
            note.vel = Core.clamp(note.vel + (rand() * 2 - 1) * v, 0.1, 1);
        });
        return notes;
    };

    const legatoNotes = (notes, amount) => {
        const a = Core.clamp(amount == null ? 0.9 : amount, 0, 1.05);
        const sorted = notes.slice().sort((x, y) => x.start - y.start);
        sorted.forEach((note, i) => {
            const next = sorted[i + 1];
            if (!next) return;
            const gap = next.start - note.start;
            if (gap > 0 && gap < 8) note.dur = Math.max(0.05, gap * a);
        });
        return notes;
    };

    const transposeNotes = (notes, semitones) => {
        notes.forEach(note => { note.pitch = Core.clamp(note.pitch + semitones, 0, 127); });
        return notes;
    };

    const snapNotesToScale = (notes, keyRoot, mode, semitoneTolerance) => {
        const tolerance = semitoneTolerance == null ? 1 : semitoneTolerance;
        notes.forEach(note => {
            const nearest = Theory.nearestScalePitch(note.pitch, keyRoot, mode);
            if (Math.abs(nearest - note.pitch) <= tolerance) note.pitch = nearest;
        });
        return notes;
    };

    const removeDuplicates = notes => {
        const seen = new Set();
        return notes.filter(note => {
            const key = note.pitch + '@' + note.start.toFixed(3);
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        });
    };

    const sortNotes = track => {
        track.notes.sort((a, b) => (a.start - b.start) || (a.pitch - b.pitch));
        return track;
    };


    const progressionFor = (project, progId) => {
        const prog = Theory.PROGRESSIONS.filter(p => p.id === progId)[0] || Theory.PROGRESSIONS[0];
        return prog;
    };

    const chordTimeline = (project, progId) => {
        const prog = progressionFor(project, progId);
        const mode = prog.mode || project.key.mode;
        const chords = Theory.buildProgression(project.key.root, mode, prog.degrees, {seventh: !!prog.seventh});
        return {prog, chords};
    };

    const genChords = (project, options) => {
        const opts = options || {};
        const {chords} = chordTimeline(project, opts.progId);
        const notes = [];
        const total = totalBeats(project);
        const perBar = project.beatsPerBar;
        const octave = opts.octave == null ? 4 : opts.octave;
        const rhythm = opts.rhythm || 'sustain';
        const arp = opts.arp || 'up';

        for (let start = 0, index = 0; start < total; start += perBar, index += 1) {
            const chord = chords[index % chords.length];
            const pitches = Theory.chordPitches(chord.rootPc, chord.type, octave, {seventh: false});
            const barLen = Math.min(perBar, total - start);
            if (rhythm === 'sustain') {
                pitches.forEach(pitch => notes.push(makeNote(pitch, start, barLen * 0.98, 0.62)));
            } else {
                const step = rhythm === 'half' ? perBar / 2 : rhythm === 'quarter' ? 1 : perBar / 4;
                const count = Math.max(1, Math.floor(barLen / step));
                for (let i = 0; i < count; i += 1) {
                    if (rhythm === 'arp') {
                        const order = arp === 'down' ? pitches.length - 1 - (i % pitches.length) : i % pitches.length;
                        notes.push(makeNote(pitches[order] + 12, start + i * step, step * 0.92, 0.6));
                    } else {
                        pitches.forEach(pitch => notes.push(makeNote(pitch, start + i * step, step * 0.92, 0.58)));
                    }
                }
            }
        }
        return notes;
    };

    const DRUM_HIT_VEL = {x: 0.72, X: 0.95, o: 0.6};

    const genDrums = (project, options) => {
        const opts = options || {};
        const style = DRUM_STYLES[opts.style] || DRUM_STYLES.pop;
        const notes = [];
        const stepsPerBar = 16;
        const stepBeats = project.beatsPerBar / stepsPerBar;
        const rand = Core.mulberry32(opts.seed || 7);
        const bars = project.bars;
        const fillBar = opts.fill ? bars - 1 : -1;

        for (let bar = 0; bar < bars; bar += 1) {
            const barStart = bar * project.beatsPerBar;
            Object.keys(DRUM_PITCH).forEach(key => {
                const pattern = style[key] || '';
                if (!pattern) return;
                for (let step = 0; step < stepsPerBar && step < pattern.length; step += 1) {
                    const ch = pattern[step];
                    if (ch === '.') continue;
                    const base = DRUM_HIT_VEL[ch] || 0.7;
                    notes.push(makeNote(DRUM_PITCH[key], barStart + step * stepBeats, stepBeats * 0.9,
                        Core.clamp(base + (rand() - 0.5) * 0.08, 0.2, 1)));
                }
            });
            if (bar === fillBar) {
                for (let step = 8; step < stepsPerBar; step += 1) {
                    notes.push(makeNote(DRUM_PITCH.snare, barStart + step * stepBeats, stepBeats * 0.9,
                        0.5 + (step - 8) * 0.04));
                }
            }
        }
        return notes;
    };

    const genBass = (project, options) => {
        const opts = options || {};
        const {chords} = chordTimeline(project, opts.progId);
        const style = opts.style || 'eighths';
        const notes = [];
        const perBar = project.beatsPerBar;
        const total = totalBeats(project);
        const rand = Core.mulberry32(opts.seed || 11);

        for (let start = 0, index = 0; start < total; start += perBar, index += 1) {
            const chord = chords[index % chords.length];
            let root = 36 + Core.pc(chord.rootPc);
            if (root > 47) root -= 12;
            const fifth = root + 7;
            const barLen = Math.min(perBar, total - start);
            if (style === 'pulse') {
                for (let i = 0; i < 4; i += 1) notes.push(makeNote(root, start + i, 0.9, 0.75));
            } else if (style === 'eighths') {
                for (let i = 0; i < 8; i += 1) notes.push(makeNote(root, start + i * 0.5, 0.45, i % 2 ? 0.6 : 0.78));
            } else if (style === 'octave') {
                for (let i = 0; i < 8; i += 1) notes.push(makeNote(i % 2 ? root + 12 : root, start + i * 0.5, 0.42, i % 2 ? 0.62 : 0.8));
            } else if (style === 'walk') {
                const fourth = root + 5;
                const seq = [root, fifth, root + 12, fourth];
                for (let i = 0; i < 4; i += 1) notes.push(makeNote(seq[i], start + i, 0.9, 0.7));
            } else {
                const sync = [0, 0.75, 1.5, 2.5, 3, 3.5];
                sync.forEach(pos => {
                    notes.push(makeNote(pos % 2 ? root + 12 : root, start + pos, 0.4, 0.68));
                });
            }
            if (rand() < 0.25) notes.push(makeNote(fifth, start + barLen - 0.5, 0.4, 0.5));
        }
        return notes;
    };

    const genMelody = (project, options) => {
        const opts = options || {};
        const step = opts.step || 0.5;
        const density = opts.density == null ? 0.62 : opts.density;
        const octave = opts.octave == null ? 5 : opts.octave;
        const rand = Core.mulberry32(opts.seed || 23);
        const steps = Math.floor(project.beatsPerBar / step);
        const notes = [];
        const scale = Theory.scaleOf(project.key.mode).steps;
        const motif = [];

        for (let i = 0; i < steps * 2; i += 1) {
            if (rand() > density) {
                motif.push(null);
                continue;
            }
            const degree = Math.floor(rand() * scale.length);
            const octaveJump = rand() < 0.12 ? 12 : 0;
            motif.push({
                degree,
                len: rand() < 0.2 ? step * 2 : step,
                vel: Core.clamp(0.55 + rand() * 0.35, 0.3, 1),
                octaveJump
            });
        }

        const bars = project.bars;
        for (let bar = 0; bar < bars; bar += 1) {
            const barStart = bar * project.beatsPerBar;
            for (let i = 0; i < steps; i += 1) {
                const cell = motif[(bar % 2) * steps + i];
                if (!cell) continue;
                const degree = cell.degree;
                const pitch = (octave + 1) * 12 + project.key.root + scale[degree % scale.length] + cell.octaveJump;
                notes.push(makeNote(pitch, barStart + i * step, cell.len * 0.95, cell.vel));
            }
        }
        return notes;
    };

    const writeGenerated = (project, name, inst, notes, options) => {
        const opts = options || {};
        let track = project.tracks.filter(t => t.name === name)[0];
        if (track && !opts.forceNew) {
            track.notes = notes;
            track.inst = inst;
        } else {
            track = addTrack(project, {name, inst, color: opts.color});
            track.notes = notes;
        }
        sortNotes(track);
        return track;
    };


    const AUTOMATION_TARGETS = [
        {key: 'vol', name: '音量', min: 0, max: 1.2, def: 0.8},
        {key: 'pan', name: '声像', min: -1, max: 1, def: 0},
        {key: 'send', name: '混响发送', min: 0, max: 1, def: 0.12}
    ];

    const targetSpec = key => AUTOMATION_TARGETS.filter(item => item.key === key)[0] || AUTOMATION_TARGETS[0];

    const createAutomation = (target, spec) => {
        const legacy = targetSpec(target);
        return {
            id: Core.uid('auto'),
            target: spec && spec.target ? spec.target : legacy.key,
            name: spec && spec.name ? spec.name : legacy.name,
            min: spec && Number.isFinite(spec.min) ? spec.min : legacy.min,
            max: spec && Number.isFinite(spec.max) ? spec.max : legacy.max,
            def: spec && Number.isFinite(spec.def) ? spec.def : legacy.def,
            points: [],
            clips: []
        };
    };

    const ensureEffectVolumeAutomation = (project, track) => {
        if (!track || track.type !== 'effect') return;
        if ((track.automation || []).some(auto => auto.target === 'volume')) return;
        if (!Array.isArray(track.automation)) track.automation = [];
        const auto = createAutomation('volume', {target: 'volume', name: '音量', min: 0, max: 1.2, def: track.vol});
        track.automation.push(auto);
    };

    const automationSpec = auto => {
        const legacy = targetSpec(auto && auto.target);
        return {
            name: auto && auto.name ? auto.name : legacy.name,
            min: auto && Number.isFinite(auto.min) ? auto.min : legacy.min,
            max: auto && Number.isFinite(auto.max) ? auto.max : legacy.max,
            def: auto && Number.isFinite(auto.def) ? auto.def : legacy.def
        };
    };

    const automationValueAt = (auto, beat) => {
        const clips = (auto && auto.clips) || [];
        if (clips.length && !clips.some(clip => beat >= clip.start - 1e-6 && beat <= clip.end + 1e-6)) return null;
        const points = ((auto && auto.points) || []).slice().sort((a, b) => a.beat - b.beat);
        if (!points.length) return null;
        if (beat <= points[0].beat) return points[0].value;
        const last = points[points.length - 1];
        if (beat >= last.beat) return last.value;
        for (let i = 0; i < points.length - 1; i += 1) {
            const a = points[i];
            const b = points[i + 1];
            if (beat < a.beat || beat > b.beat) continue;
            const span = b.beat - a.beat;
            if (span <= 1e-9) return b.value;
            const t = (beat - a.beat) / span;
            if (!a.curve && !b.curve) return a.value + (b.value - a.value) * t;
            const slope = (b.value - a.value) / span;
            const prev = points[i - 1] || null;
            const next = points[i + 2] || null;
            const tangent = (leftSlope, rightSlope, leftWidth, rightWidth) => {
                if (leftSlope * rightSlope <= 0) return 0;
                const w1 = 2 * rightWidth + leftWidth;
                const w2 = rightWidth + 2 * leftWidth;
                return (w1 + w2) / (w1 / leftSlope + w2 / rightSlope);
            };
            const m0 = prev
                ? tangent((a.value - prev.value) / Math.max(1e-9, a.beat - prev.beat), slope, a.beat - prev.beat, span)
                : slope;
            const m1 = next
                ? tangent(slope, (next.value - b.value) / Math.max(1e-9, next.beat - b.beat), span, next.beat - b.beat)
                : slope;
            const t2 = t * t;
            const t3 = t2 * t;
            const value = (2 * t3 - 3 * t2 + 1) * a.value + (t3 - 2 * t2 + t) * m0 * span +
                (-2 * t3 + 3 * t2) * b.value + (t3 - t2) * m1 * span;
            const spec = automationSpec(auto);
            return Core.clamp(value, spec.min, spec.max);
        }
        return last.value;
    };
    const addAutomationPoint = (auto, beat, value, curve) => {
        const spec = automationSpec(auto);
        const point = {
            beat: Math.max(0, Number(beat) || 0),
            value: Core.clamp(Number(value) || 0, spec.min, spec.max),
            curve: !!curve
        };
        const existing = auto.points.filter(item => Math.abs(item.beat - point.beat) < 1 / 32)[0];
        if (existing) {
            existing.value = point.value;
        } else {
            auto.points.push(point);
            auto.points.sort((a, b) => a.beat - b.beat);
        }
        return point;
    };

    const removeAutomationPoint = (auto, point) => {
        const index = auto.points.indexOf(point);
        if (index >= 0) auto.points.splice(index, 1);
    };


    const insertSpace = (project, atBeat, beats) => {
        const from = Math.max(0, atBeat);
        const span = Math.max(0.25, beats);
        project.tracks.forEach(track => {
            track.notes.forEach(note => {
                if (note.start >= from - 1e-6) note.start += span;
                else if (note.start + note.dur > from + 1e-6) note.dur += span;
            });
            (track.audio || []).forEach(clip => {
                if (clip.start >= from - 1e-6) clip.start += span;
                else if (clip.start + clip.dur > from + 1e-6) clip.dur += span;
            });
            (track.automation || []).forEach(auto => {
                auto.points.forEach(point => {
                    if (point.beat >= from - 1e-6) point.beat += span;
                });
            });
        });
        const bars = Math.ceil((totalBeats(project) + span) / project.beatsPerBar);
        project.bars = Math.max(project.bars, bars);
    };

    const deleteSpace = (project, atBeat, beats) => {
        const from = Math.max(0, atBeat);
        const to = from + Math.max(0.25, beats);
        project.tracks.forEach(track => {
            track.notes = track.notes.filter(note => !(note.start >= from - 1e-6 && note.start < to));
            track.notes.forEach(note => {
                if (note.start >= to - 1e-6) note.start -= (to - from);
                else if (note.start + note.dur > to) note.dur = Math.max(0.0625, note.dur - (to - from));
            });
            track.audio = (track.audio || []).filter(clip => !(clip.start >= from - 1e-6 && clip.start < to));
            track.audio.forEach(clip => {
                if (clip.start >= to - 1e-6) clip.start -= (to - from);
                else if (clip.start + clip.dur > to) clip.dur = Math.max(0.05, clip.dur - (to - from));
            });
            (track.automation || []).forEach(auto => {
                auto.points = auto.points.filter(point => !(point.beat >= from - 1e-6 && point.beat < to));
                auto.points.forEach(point => {
                    if (point.beat >= to - 1e-6) point.beat = Math.max(0, point.beat - (to - from));
                });
            });
        });
        project.tracks.forEach(sortNotes);
    };


    const christmasWaltz = () => {
        const song = createProject({bars: 16, bpm: 110, beatsPerBar: 3});
        song.beatsPerBar = 3;
        song.author = 'Gandi3 mEP';
        const bells = addTrack(song, {name: '雪夜钟声', inst: 'bell'});
        const keys = addTrack(song, {name: '炉火钢琴', inst: 'piano'});
        const strings = addTrack(song, {name: '冬夜弦乐', inst: 'strings'});
        const bass = addTrack(song, {name: '圆舞低音', inst: 'bass'});
        bells.vol = 0.76; keys.vol = 0.54; strings.vol = 0.29; bass.vol = 0.39;
        const chords = [
            [36,60,64,67], [35,59,62,67], [33,57,60,64], [31,55,59,62],
            [29,57,60,65], [28,55,60,64], [26,57,60,62,65], [31,55,59,62,65],
            [36,60,64,67], [40,59,64,68], [33,57,60,64], [31,55,58,60,64],
            [29,57,60,65], [26,57,60,62,65], [31,55,59,62,65], [36,55,60,64]
        ];
        const phrases = [
            [76,79,84,83,79], [74,79,83,81,79], [76,72,69,72,76], [79,74,71],
            [81,84,89,88,84], [79,76,72,76,79], [77,81,84,86,81], [83,81,79],
            [88,84,79,83,84], [83,80,76,80,83], [84,88,93,91,88], [86,82,79],
            [89,88,84,81,84], [86,84,81,77,81], [83,86,89,86,83], [84]
        ];
        chords.forEach(([low, ...voicing], bar) => {
            const at = bar * 3;
            const last = bar === 15;
            const melody = phrases[bar];
            const rhythm = last ? [2.85] : melody.length === 3 ? [1.5, 0.5, 1] :
                bar % 2 ? [0.5, 0.5, 1, 0.5, 0.5] : [1, 0.5, 0.5, 0.5, 0.5];
            let beat = at;
            melody.forEach((pitch, i) => {
                addNote(bells, pitch, beat, rhythm[i] * 0.91, i === 0 ? 0.88 : 0.67);
                beat += rhythm[i];
            });
            addNote(bass, low, at, last ? 2.8 : 0.81, 0.72);
            if (!last && bar % 2) addNote(bass, low + 12, at + 2.5, 0.37, 0.39);
            for (const pulse of last ? [0] : [1, 2]) {
                voicing.forEach((pitch, i) => addNote(keys, pitch, at + pulse + i * 0.018,
                    last ? 2.75 : 0.56, pulse === 2 ? 0.42 : 0.56));
            }
            if (bar >= 4) voicing.slice(-2).forEach(pitch => addNote(strings, pitch, at, 2.94, bar < 8 ? 0.41 : 0.57));
            if (bar >= 8 && !last) addNote(keys, voicing[0] + 12, at + 1.5, 0.38, 0.46);
        });
        song.tracks.forEach(sortNotes);
        return song;
    };

    const TEMPLATES = {
        christmas: {name: '圣诞夜的小邮车', build: christmasWaltz},
        blank: {name: '空白工程', build: () => {
            const project = createProject({bars: 16});
            addTrack(project, {name: '钢琴', inst: 'piano'});
            return project;
        }},
        reply: {name: 'The Reply', build: () => {
            if (typeof DefaultSong !== 'undefined') return deserialize(JSON.stringify(DefaultSong));
            return createProject({bars: 16});
        }}
    };

    const applyTemplate = kind => {
        const template = TEMPLATES[kind] || TEMPLATES.blank;
        const project = template.build();
        project.title = template.name;
        return project;
    };


    const splitAtBeat = (project, beat) => {
        const at = Math.max(0, Number(beat) || 0);
        let changed = 0;
        project.tracks.forEach(track => {
            const extraNotes = [];
            track.notes.forEach(note => {
                if (note.start < at - 1e-6 && note.start + note.dur > at + 1e-6) {
                    const rest = note.start + note.dur - at;
                    note.dur = at - note.start;
                    extraNotes.push(makeNote(note.pitch, at, rest, note.vel));
                    changed += 1;
                }
            });
            if (extraNotes.length) {
                track.notes = track.notes.concat(extraNotes);
                sortNotes(track);
            }
            if (Array.isArray(track.audio)) {
                const extraClips = [];
                track.audio.forEach(clip => {
                    if (clip.start < at - 1e-6 && clip.start + clip.dur > at + 1e-6) {
                        const rest = clip.start + clip.dur - at;
                        const rate = Math.pow(2, Core.clamp(Number(clip.pitch) || 0, -24, 24) / 12) * Core.clamp(Number(clip.speed) || 1, 0.25, 4);
                        const offset = (clip.offset || 0) + Core.beatToTime(at - clip.start, project.bpm) * rate;
                        const total = Math.max(1, (clip.peaks || []).length);
                        const cut = Math.max(1, Math.min(total - 1, Math.round(((at - clip.start) / clip.dur) * total)));
                        const leftPeaks = clip.peaks.slice(0, cut);
                        const rightPeaks = clip.peaks.slice(cut);
                        clip.dur = at - clip.start;
                        clip.peaks = leftPeaks;
                        extraClips.push(createAudioClip({
                            sampleId: clip.sampleId, name: clip.name, start: at, dur: rest,
                            offset, peaks: rightPeaks,
                            gain: clip.gain, pitch: clip.pitch, speed: clip.speed, reverse: clip.reverse
                        }));
                        changed += 1;
                    }
                });
                if (extraClips.length) track.audio = track.audio.concat(extraClips);
            }
        });
        return changed;
    };


    const serialize = project => JSON.stringify({
        app: 'gandi3-music-editor-plus',
        version: 1,
        savedAt: new Date().toISOString(),
        lastSavedAt: project.lastSavedAt || 0,
        project: {
            title: project.title,
            author: project.author,
            createdAt: project.createdAt,
            bpm: project.bpm,
            beatsPerBar: project.beatsPerBar,
            bars: project.bars,
            key: project.key,
            master: {vol: project.master.vol, pan: project.master.pan || 0, fx: project.master.fx},
            viz: project.viz || [],
            tracks: project.tracks.map(t => ({
                id: t.id, type: t.type || (DRUM_INST_IDS.indexOf(t.inst) >= 0 ? 'drum' : 'keyboard'),
                routeTo: t.routeTo || 'master',
                sends: (t.sends || []).map(send => ({targetId: send.targetId, amount: send.amount, on: send.on !== false})),
                name: t.name, color: t.color, inst: t.inst, vol: t.vol, pan: t.pan,
                mute: t.mute, solo: t.solo, eq: t.eq, send: t.send, sendOn: t.sendOn !== false,
                fx: t.fx, tone: t.tone, notes: t.notes,
                automation: t.automation || [],
                audio: (t.audio || []).map(clip => ({
                    id: clip.id, sampleId: clip.sampleId, name: clip.name, start: clip.start, dur: clip.dur,
                    offset: clip.offset, gain: clip.gain, pitch: clip.pitch || 0, speed: clip.speed || 1, reverse: !!clip.reverse, peaks: clip.peaks
                })),
                ccLinks: t.ccLinks || [],
                drumPads: t.drumPads || [],
                drumSamples: t.drumSamples || {},
                clipCuts: t.clipCuts || [],
                clipLoops: t.clipLoops || [],
                clipRegions: t.clipRegions || [],
                channelId: t.channelId || t.id
            }))
        }
    });

    const normalizeTrack = (raw, index) => {
        const track = createTrack({
            id: typeof raw.id === 'string' ? raw.id : undefined,
            name: typeof raw.name === 'string' ? raw.name.slice(0, 40) : '轨道 ' + (index + 1),
            color: safeColor(raw.color, COLORS[index % COLORS.length]),
            inst: typeof raw.inst === 'string' ? raw.inst : 'piano',
            vol: Number(raw.vol),
            pan: Number(raw.pan),
            mute: !!raw.mute,
            send: Number(raw.send)
        });
        track.type = ['keyboard', 'drum', 'effect', 'audio'].indexOf(raw.type) >= 0
            ? raw.type : inferTrackType(raw);
        track.routeTo = typeof raw.routeTo === 'string' && raw.routeTo ? raw.routeTo : 'master';
        track.sends = (Array.isArray(raw.sends) ? raw.sends : []).slice(0, 16).map(send => {
            const amount = send && send.amount != null ? Number(send.amount) : NaN;
            return {
                targetId: send && send.targetId,
                amount: Core.clamp(Number.isFinite(amount) ? amount : 0.2, 0, 2),
                on: !send || send.on !== false
            };
        }).filter(send => typeof send.targetId === 'string' && send.targetId && send.targetId !== track.id);
        track.solo = !!raw.solo;
        track.sendOn = raw.sendOn !== false;
        track.eq = {
            low: Core.clamp(Number(raw.eq && raw.eq.low) || 0, -12, 12),
            mid: Core.clamp(Number(raw.eq && raw.eq.mid) || 0, -12, 12),
            high: Core.clamp(Number(raw.eq && raw.eq.high) || 0, -12, 12)
        };
        if (!isFinite(track.vol)) track.vol = 0.8;
        if (!isFinite(track.pan)) track.pan = 0;
        if (!isFinite(track.send)) track.send = 0.12;
        track.vol = Core.clamp(track.vol, 0, 1.2);
        track.pan = Core.clamp(track.pan, -1, 1);
        track.send = Core.clamp(track.send, 0, 1);
        if (raw.tone && typeof raw.tone === 'object') {
            const tone = {};
            ['attack', 'decay', 'sustain', 'release', 'cutoff', 'resonance', 'transpose'].forEach(key => {
                const value = Number(raw.tone[key]);
                if (isFinite(value)) tone[key] = value;
            });
            track.tone = Object.keys(tone).length ? tone : null;
        }
        track.fx = normalizeFxList(raw.fx, defaultFx());
        track.automation = (Array.isArray(raw.automation) ? raw.automation : []).slice(0, 8).map(item => {
            const spec = {
                target: item && typeof item.target === 'string' ? item.target : undefined,
                name: item && typeof item.name === 'string' ? item.name : undefined,
                min: item && Number.isFinite(Number(item.min)) ? Number(item.min) : undefined,
                max: item && Number.isFinite(Number(item.max)) ? Number(item.max) : undefined,
                def: item && Number.isFinite(Number(item.def)) ? Number(item.def) : undefined
            };
            const auto = createAutomation(spec.target, spec);
            const range = automationSpec(auto);
            auto.points = (item && Array.isArray(item.points) ? item.points : []).slice(0, 512).map(point => ({
                beat: Math.max(0, Number(point.beat) || 0),
                value: Core.clamp(Number(point.value) || 0, range.min, range.max),
                curve: !!point.curve
            })).sort((a, b) => a.beat - b.beat);
            auto.clips = (item && Array.isArray(item.clips) ? item.clips : []).slice(0, 64).map(clip => ({
                id: clip.id || Core.uid('aclip'),
                start: Math.max(0, Number(clip.start) || 0),
                end: Math.max(0, Number(clip.end) || 0)
            })).filter(clip => clip.end > clip.start);
            return auto;
        });
        track.audio = (Array.isArray(raw.audio) ? raw.audio : []).slice(0, 64).map(item => {
            const clip = createAudioClip(item);
            clip.sampleId = typeof item.sampleId === 'string' ? item.sampleId : '';
            clip.name = typeof item.name === 'string' ? item.name.slice(0, 60) : '音频';
            clip.dur = Core.clamp(Number(item.dur) || 1, 0.05, 600);
            clip.offset = Core.clamp(Number(item.offset) || 0, 0, 3600);
            clip.pitch = Core.clamp(Number(item.pitch) || 0, -24, 24);
            clip.speed = Core.clamp(Number(item.speed) || 1, 0.25, 4);
            clip.reverse = !!item.reverse;
            clip.peaks = (Array.isArray(item.peaks) ? item.peaks : []).slice(0, 512)
                .map(value => Core.clamp(Number(value) || 0, 0, 1));
            return clip;
        });
        track.clipRegions = (Array.isArray(raw.clipRegions) ? raw.clipRegions : []).slice(0, 256)
            .map(item => ({
                id: item.id || Core.uid('r'),
                start: Math.max(0, Number(item.start) || 0),
                end: Math.max(0, Number(item.end) || 0)
            })).filter(item => item.end > item.start + 0.01);
        track.clipLoops = (Array.isArray(raw.clipLoops) ? raw.clipLoops : []).slice(0, 64)
            .map(item => ({
                start: Math.max(0, Number(item.start) || 0),
                baseStart: Math.max(0, Number(item.baseStart) || 0),
                baseEnd: Math.max(0, Number(item.baseEnd) || 0),
                end: Math.max(0, Number(item.end) || 0)
            }));
        track.clipCuts = (Array.isArray(raw.clipCuts) ? raw.clipCuts : []).slice(0, 256)
            .map(value => Math.max(0, Number(value) || 0)).sort((a, b) => a - b);
        track.drumSamples = {};
        let drumCount = 0;
        for (const key in (raw.drumSamples || {})) {
            if (!Object.prototype.hasOwnProperty.call(raw.drumSamples, key)) continue;
            if (drumCount >= 128) break;
            const value = raw.drumSamples[key];
            if (typeof value === 'string' && value) {
                track.drumSamples[Number(key)] = value;
                drumCount += 1;
            }
        }
        track.drumPads = (Array.isArray(raw.drumPads) ? raw.drumPads : []).slice(0, 24)
            .map(pitch => Core.clamp(Math.round(Number(pitch) || 36), 0, 127));
        track.ccLinks = (Array.isArray(raw.ccLinks) ? raw.ccLinks : []).slice(0, 8)
            .map(item => ({param: ['vol', 'pan', 'send'].indexOf(item && item.param) >= 0 ? item.param : 'vol', cc: Core.clamp(Math.round(Number(item && item.cc) || 1), 0, 127)}));
        track.notes = (Array.isArray(raw.notes) ? raw.notes : []).slice(0, 8000).map(n => {
            const note = makeNote(Number(n.pitch) || 60, Number(n.start) || 0, Number(n.dur) || 0.5, Number(n.vel));
            if (n.gen) note.gen = String(n.gen);
            return note;
        }).filter(n => n.pitch >= 0 && n.pitch <= 127);
        return track;
    };

    const deserialize = text => {
        let data;
        try {
            data = JSON.parse(text);
        } catch (error) {
            throw new Error('工程文件不是合法 JSON');
        }
        const source = data && data.project ? data.project : data;
        if (!source || !Array.isArray(source.tracks)) throw new Error('工程文件缺少 tracks');
        const project = createProject({
            bpm: Number(source.bpm),
            beatsPerBar: Number(source.beatsPerBar),
            bars: Number(source.bars),
            root: source.key ? Number(source.key.root) : 0,
            mode: source.key ? source.key.mode : 'major'
        });
        project.bpm = Core.clamp(isFinite(project.bpm) ? project.bpm : 120, 20, 300);
        project.beatsPerBar = Core.clamp(Math.round(project.beatsPerBar || 4), 2, 12);
        project.bars = Core.clamp(Math.round(project.bars || 16), 1, 512);
        if (!Theory.SCALES[project.key.mode]) project.key.mode = 'major';
        project.key.root = Core.pc(Number(project.key.root) || 0);
        project.master.vol = Core.clamp(Number.isFinite(source.master?.vol) ? source.master.vol : 0.85, 0, 1);
        project.master.pan = Core.clamp(Number(source.master && source.master.pan) || 0, -1, 1);
        project.master.fx = normalizeFxList(source.master && source.master.fx, []);
        project.title = typeof source.title === 'string' ? source.title.slice(0, 60) : '未命名工程';
        project.author = typeof source.author === 'string' ? source.author.slice(0, 40) : '';
        project.createdAt = Number(source.createdAt) || Date.now();
        project.lastSavedAt = Number(data.lastSavedAt || source.lastSavedAt) || 0;
        project.viz = (Array.isArray(source.viz) ? source.viz : []).slice(0, 32).map(item => ({
            type: typeof item.type === 'string' ? item.type : 'system',
            x: Math.max(0, Number(item.x) || 0),
            y: Math.max(0, Number(item.y) || 0),
            collapsed: !!item.collapsed,
            targetId: item.targetId === 'master' ? 'master' : (typeof item.targetId === 'string' ? item.targetId : 'master')
        }));
        project.tracks = source.tracks.slice(0, 64).map((track, index) => normalizeTrack(track, index));
        project.tracks.forEach(track => ensureEffectVolumeAutomation(project, track));
        return project;
    };


    const snapshot = project => JSON.stringify({
        bpm: project.bpm, beatsPerBar: project.beatsPerBar, bars: project.bars,
        key: project.key, master: project.master, title: project.title, author: project.author,
        tracks: project.tracks
    });

    class History {
        constructor(limit) {
            this.limit = limit || 80;
            this.stack = [];
            this.index = -1;
        }

        reset(project) {
            this.stack = [snapshot(project)];
            this.index = 0;
        }

        commit(project) {
            const state = snapshot(project);
            if (this.stack[this.index] === state) return;
            this.stack = this.stack.slice(0, this.index + 1);
            this.stack.push(state);
            if (this.stack.length > this.limit) this.stack.shift();
            this.index = this.stack.length - 1;
        }

        canUndo() { return this.index > 0; }
        canRedo() { return this.index < this.stack.length - 1; }

        undo() {
            if (!this.canUndo()) return null;
            this.index -= 1;
            return JSON.parse(this.stack[this.index]);
        }

        redo() {
            if (!this.canRedo()) return null;
            this.index += 1;
            return JSON.parse(this.stack[this.index]);
        }

        restore(project, state) {
            project.bpm = state.bpm;
            if (state.title != null) project.title = state.title;
            if (state.author != null) project.author = state.author;
            project.beatsPerBar = state.beatsPerBar;
            project.bars = state.bars;
            project.key = state.key;
            project.master = state.master;
            project.tracks = JSON.parse(JSON.stringify(state.tracks));
        }
    }

    const demoProject = () => {
        const project = createProject({bars: 8, bpm: 96});
        const pad = addTrack(project, {name: '和弦', inst: 'pad', color: COLORS[3]});
        const bass = addTrack(project, {name: '贝斯', inst: 'bass', color: COLORS[1]});
        const drums = addTrack(project, {name: '鼓组', inst: 'kit', color: COLORS[0]});
        pad.notes = genChords(project, {progId: 'pop', rhythm: 'sustain', octave: 4});
        bass.notes = genBass(project, {progId: 'pop', style: 'eighths'});
        drums.notes = genDrums(project, {style: 'pop'});
        [pad, bass, drums].forEach(sortNotes);
        return project;
    };

    const trackType = track => (track && ['keyboard', 'drum', 'effect', 'audio'].indexOf(track.type) >= 0)
        ? track.type : inferTrackType(track || {});

    const effectTracks = project => project.tracks.filter(track => trackType(track) === 'effect');

    const inlineVolumeAutos = track => (track.automation || []).filter(auto => trackType(track) === 'effect' && auto.target === 'volume');

    const soloEffectIds = project => {
        const ids = new Set();
        const byId = new Map(project.tracks.map(track => [track.id, track]));
        const add = id => {
            if (!id || ids.has(id)) return;
            const track = byId.get(id);
            if (!track || trackType(track) !== 'effect') return;
            ids.add(id);
            if (track.routeTo && track.routeTo !== 'master') add(track.routeTo);
            (track.sends || []).forEach(send => {
                if (send && send.on !== false && send.targetId) add(send.targetId);
            });
        };
        project.tracks.filter(track => track.solo).forEach(track => {
            if (track.routeTo && track.routeTo !== 'master') add(track.routeTo);
            (track.sends || []).forEach(send => {
                if (send && send.on !== false && send.targetId) add(send.targetId);
            });
        });
        return ids;
    };

    const soloFailureIds = project => {
        const failed = new Set();
        const byId = new Map(project.tracks.map(track => [track.id, track]));
        const hasNonSoloEffect = source => {
            const seen = new Set();
            const walk = track => {
                if (!track || seen.has(track.id)) return false;
                seen.add(track.id);
                const targets = [];
                if (track.routeTo && track.routeTo !== 'master') targets.push(track.routeTo);
                (track.sends || []).forEach(send => {
                    if (send && send.on !== false && send.targetId) targets.push(send.targetId);
                });
                for (let i = 0; i < targets.length; i += 1) {
                    const target = byId.get(targets[i]);
                    if (!target || trackType(target) !== 'effect') continue;
                    if (!target.solo) return true;
                    if (walk(target)) return true;
                }
                return false;
            };
            return walk(source);
        };
        project.tracks.forEach(track => {
            if (track.solo && hasNonSoloEffect(track)) failed.add(track.id);
        });
        return failed;
    };

    const validRouteTargets = (project, trackId) => {
        const self = project.tracks.filter(track => track.id === trackId)[0];
        const targets = [{id: 'master', name: 'MASTER'}];
        effectTracks(project).forEach(track => {
            if (!self || track.id === self.id) return;
            let cursor = track;
            const seen = new Set();
            let cycle = false;
            while (cursor && cursor.routeTo && cursor.routeTo !== 'master') {
                if (seen.has(cursor.id)) { cycle = true; break; }
                seen.add(cursor.id);
                if (cursor.routeTo === (self && self.id)) { cycle = true; break; }
                cursor = project.tracks.filter(item => item.id === cursor.routeTo)[0];
            }
            if (!cycle) targets.push({id: track.id, name: track.name});
        });
        return targets;
    };

    const routeErrors = project => {
        const errors = [];
        const byId = new Map(project.tracks.map(track => [track.id, track]));
        project.tracks.forEach(track => {
            const target = track.routeTo || 'master';
            if (target !== 'master') {
                const dest = byId.get(target);
                if (!dest || trackType(dest) !== 'effect') errors.push(track.name + '：目标不存在或不是效果轨');
            }
            const routeChain = [track.name];
            let cursor = track;
            const seen = new Set();
            while (cursor && (cursor.routeTo || 'master') !== 'master') {
                if (seen.has(cursor.id)) {
                    routeChain.push(cursor.name);
                    errors.push(track.name + '：连接有循环（' + routeChain.join(' → ') + '）');
                    break;
                }
                seen.add(cursor.id);
                cursor = byId.get(cursor.routeTo);
                if (!cursor) break;
                routeChain.push(cursor.name);
                if (trackType(cursor) !== 'effect') break;
            }
            (track.sends || []).forEach(send => {
                if (!send || send.on === false) return;
                const dest = byId.get(send.targetId);
                if (!dest || trackType(dest) !== 'effect') errors.push(track.name + '：发送目标不存在或不是效果轨');
                if (send.targetId === track.id) errors.push(track.name + '：发送目标不能是自己');
            });
            const walk = (id, trail, path) => {
                if (trail.has(id)) return path.concat(id);
                trail.add(id);
                const current = byId.get(id);
                if (!current) return null;
                const next = [];
                if (current.routeTo && current.routeTo !== 'master') next.push(current.routeTo);
                (current.sends || []).forEach(send => { if (send && send.on !== false && send.targetId) next.push(send.targetId); });
                for (let i = 0; i < next.length; i += 1) {
                    const dest = byId.get(next[i]);
                    if (dest && trackType(dest) === 'effect') {
                        const cycle = walk(next[i], new Set(trail), path.concat(next[i]));
                        if (cycle) return cycle;
                    }
                }
                return null;
            };
            const cycle = walk(track.id, new Set(), [track.id]);
            if (!errors.some(item => item.indexOf(track.name + '：连接有循环') === 0) && cycle) {
                const names = cycle.map(id => (byId.get(id) || {name: id}).name);
                errors.push(track.name + '：连接有循环（' + names.join(' → ') + '）');
            }
        });
        const disconnected = disconnectedTrackIds(project);
        project.tracks.forEach(track => {
            if (!disconnected.has(track.id)) return;
            if (!errors.some(message => message.indexOf(track.name + '：') === 0)) {
                errors.push(track.name + '：未连接发送或效果轨');
            }
        });
        return errors;
    };

    const disconnectedTrackIds = project => {
        const plan = routePlan(project);
        const connected = new Set();
        project.tracks.forEach(track => {
            if (track.sendOn !== false) connected.add(track.id);
        });
        let changed = true;
        while (changed) {
            changed = false;
            project.tracks.forEach(track => {
                if (connected.has(track.id)) return;
                const entry = plan.routes.get(track.id) || {direct: null, sends: []};
                const routeOk = entry.direct && entry.direct !== 'master' && connected.has(entry.direct);
                const sendOk = (entry.sends || []).some(send => connected.has(send.targetId));
                if (routeOk || sendOk) {
                    connected.add(track.id);
                    changed = true;
                }
            });
        }
        const disconnected = new Set();
        project.tracks.forEach(track => { if (!connected.has(track.id)) disconnected.add(track.id); });
        return disconnected;
    };

    const connectError = (project, trackId, target) => {
        const track = project.tracks.filter(item => item.id === trackId)[0];
        if (!track) return '轨道不存在';
        if (target === 'master') return '';
        const dest = project.tracks.filter(item => item.id === target)[0];
        if (!dest || trackType(dest) !== 'effect') return '目标不存在或不是效果轨';
        if (track.id === dest.id) return '不能连接到自身';
        const byId = new Map(project.tracks.map(item => [item.id, item]));
        const chain = [track.name];
        let cursor = dest;
        while (cursor) {
            if (cursor.id === track.id) {
                chain.push(track.name);
                return '会形成循环：' + chain.join(' → ');
            }
            chain.push(cursor.name);
            if (!cursor.routeTo || cursor.routeTo === 'master') break;
            cursor = byId.get(cursor.routeTo);
        }
        return '';
    };

    const routePlan = project => {
        const routes = new Map();
        const errors = [];
        const byId = new Map(project.tracks.map(track => [track.id, track]));
        const routeEdges = new Map();
        project.tracks.forEach(track => {
            let direct = 'master';
            const target = track.routeTo || 'master';
            if (target !== 'master') {
                const dest = byId.get(target);
                if (dest && trackType(dest) === 'effect') {
                    direct = target;
                    routeEdges.set(track.id, target);
                } else {
                    direct = null;
                    errors.push(track.name + '：目标不存在或不是效果轨');
                }
            }
            routes.set(track.id, {direct, sends: []});
        });
        const routeReach = (fromId, toId) => {
            const seen = new Set();
            const walk = id => {
                if (!id || seen.has(id)) return false;
                if (id === toId) return true;
                seen.add(id);
                const next = routeEdges.get(id);
                return next ? walk(next) : false;
            };
            return walk(fromId);
        };
        const cyclicRoutes = new Set();
        project.tracks.forEach(track => {
            const target = routeEdges.get(track.id);
            if (target && routeReach(target, track.id)) cyclicRoutes.add(track.id);
        });
        cyclicRoutes.forEach(id => {
            const track = byId.get(id);
            routeEdges.delete(id);
            const entry = routes.get(id);
            if (entry) entry.direct = null;
            if (track) errors.push(track.name + '：连接有循环');
        });
        const reaches = (fromId, toId, sendMap) => {
            const seen = new Set();
            const walk = id => {
                if (!id || seen.has(id)) return false;
                if (id === toId) return true;
                seen.add(id);
                const route = routeEdges.get(id);
                if (route && walk(route)) return true;
                const sends = sendMap.get(id) || [];
                return sends.some(send => send && send.targetId && walk(send.targetId));
            };
            return walk(fromId);
        };
        const sendMap = new Map();
        project.tracks.forEach(track => {
            (track.sends || []).forEach(send => {
                if (!send || send.on === false || !send.targetId) return;
                const target = byId.get(send.targetId);
                if (!target || trackType(target) !== 'effect' || send.targetId === track.id) {
                    errors.push(track.name + '：发送目标无效');
                    return;
                }
                const existing = sendMap.get(track.id) || [];
                if (reaches(send.targetId, track.id, sendMap)) {
                    errors.push(track.name + '：连接有循环');
                    return;
                }
                existing.push(send);
                sendMap.set(track.id, existing);
                routes.get(track.id).sends.push(send);
            });
        });
        return {routes, errors};
    };

    const canRouteTo = (project, trackId, target) => {
        const track = project.tracks.filter(item => item.id === trackId)[0];
        const byId = new Map(project.tracks.map(item => [item.id, item]));
        if (!track) return false;
        if (target === 'master') return true;
        const dest = byId.get(target);
        if (!dest || trackType(dest) !== 'effect' || dest.id === track.id) return false;
        const plan = routePlan(project);
        const seen = new Set();
        const walk = id => {
            if (!id || seen.has(id)) return false;
            if (id === track.id) return true;
            seen.add(id);
            const route = plan.routes.get(id) && plan.routes.get(id).direct;
            if (route && route !== 'master' && walk(route)) return true;
            const sends = (plan.routes.get(id) || {sends: []}).sends;
            return sends.some(send => walk(send.targetId));
        };
        return !walk(target);
    };

    // 故意不自动拒绝无效的发送：自动拒绝会把真实问题藏起来；
    // 保留连接并通过 disconnected 红字显示环路/失效 Aux，用户才能判断问题来源。
    const connectTrack = (project, trackId, target) => {
        const track = project.tracks.filter(item => item.id === trackId)[0];
        if (!track || typeof target !== 'string' || !target) return false;
        if (!canRouteTo(project, trackId, target)) return false;
        track.routeTo = target;
        return true;
    };

    return {
        COLORS, DRUM_NAMES, DRUM_LAYOUT, DRUM_PITCH, DRUM_STYLES, BASS_STYLES,
        automationSpec,
        trackType, effectTracks, validRouteTargets, routePlan, canRouteTo, routeErrors, disconnectedTrackIds, soloEffectIds, soloFailureIds, connectError, connectTrack, inlineVolumeAutos,
        FX_TYPES, acceptsFx, createFx, defaultFx, normalizeFxList,
        AUTOMATION_TARGETS, targetSpec, createAutomation, automationValueAt,
        addAutomationPoint, removeAutomationPoint,
        createAudioClip, addAudioClip, splitAtBeat,
        insertSpace, deleteSpace, TEMPLATES, applyTemplate,
        COLORS, createProject, createTrack, addTrack, removeTrack, ensureTrack, trackById,
        totalBeats, makeNote, addNote, removeNotes, notesInRange,
        quantizeNotes, swingNotes, humanizeNotes, legatoNotes, transposeNotes,
        snapNotesToScale, removeDuplicates, sortNotes,
        chordTimeline, genChords, genDrums, genBass, genMelody, writeGenerated,
        serialize, deserialize, snapshot, History, demoProject
    };
})();


/* GMW · MIDI：标准 MIDI 文件写出 / 读入（给 Gandi 编曲台的 MIDI 导入用） */
const Midi = (() => {
    const TICKS = 480;

    const GM_PROGRAM = {
        piano: 0, epiano: 4, bell: 14, organ: 19, guitar: 25, strings: 48,
        pad: 89, choir: 52, brass: 61, flute: 73, lead: 81, bass: 33, sub: 38,
        kit: 0, '808kit': 0
    };

    const PROGRAM_INST = [
        {max: 5, inst: 'piano'}, {max: 7, inst: 'epiano'}, {max: 15, inst: 'bell'},
        {max: 23, inst: 'organ'}, {max: 31, inst: 'guitar'}, {max: 39, inst: 'bass'},
        {max: 55, inst: 'strings'}, {max: 60, inst: 'brass'}, {max: 64, inst: 'brass'},
        {max: 71, inst: 'flute'}, {max: 79, inst: 'lead'}, {max: 95, inst: 'pad'},
        {max: 127, inst: 'lead'}
    ];

    const instFromProgram = program => {
        const hit = PROGRAM_INST.filter(item => program <= item.max)[0];
        return hit ? hit.inst : 'piano';
    };

    const pushVlq = (out, value) => {
        let v = Math.max(0, Math.round(value));
        const bytes = [v & 0x7f];
        v >>= 7;
        while (v > 0) {
            bytes.unshift((v & 0x7f) | 0x80);
            v >>= 7;
        }
        out.push.apply(out, bytes);
    };

    const utf8 = text => {
        const source = String(text);
        if (typeof TextEncoder !== 'undefined') return Array.from(new TextEncoder().encode(source));
        const bytes = [];
        for (let i = 0; i < source.length; i += 1) {
            const code = source.charCodeAt(i);
            if (code < 0x80) bytes.push(code);
            else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
            else bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
        }
        return bytes;
    };

    const metaText = (out, delta, type, text) => {
        pushVlq(out, delta);
        const bytes = utf8(text);
        out.push(0xff, type);
        pushVlq(out, bytes.length);
        out.push.apply(out, bytes);
    };

    const noteEvents = (track, channel) => {
        const events = [];
        const beatTicks = TICKS;
        track.notes.forEach(note => {
            const start = Math.round(note.start * beatTicks);
            const end = Math.max(start + 1, Math.round((note.start + note.dur) * beatTicks));
            const vel = Math.max(1, Math.min(127, Math.round(note.vel * 127)));
            events.push({tick: start, order: 1, bytes: [0x90 | channel, note.pitch & 0x7f, vel]});
            events.push({tick: end, order: 0, bytes: [0x80 | channel, note.pitch & 0x7f, 0x40]});
        });
        return events;
    };

    const write = project => {
        const trackChunks = [];
        const conductor = [];
        const microseconds = Math.round(60000000 / project.bpm);
        metaText(conductor, 0, 0x03, 'GMW ' + project.bars + ' bars');
        pushVlq(conductor, 0);
        conductor.push(0xff, 0x51, 0x03, (microseconds >> 16) & 0xff, (microseconds >> 8) & 0xff, microseconds & 0xff);
        pushVlq(conductor, 0);
        conductor.push(0xff, 0x58, 0x04, project.beatsPerBar, 2, 24, 8);
        pushVlq(conductor, 0);
        conductor.push(0xff, 0x2f, 0x00);
        trackChunks.push(conductor);

        let channel = 0;
        project.tracks.forEach(track => {
            const isDrum = track.inst === 'kit' || track.inst === '808kit';
            const ch = isDrum ? 9 : channel;
            if (!isDrum) channel = (channel + 1) % 9;
            const body = [];
            metaText(body, 0, 0x03, track.name);
            pushVlq(body, 0);
            body.push(0xc0 | ch, (GM_PROGRAM[track.inst] == null ? 0 : GM_PROGRAM[track.inst]) & 0x7f);
            pushVlq(body, 0);
            body.push(0xb0 | ch, 7, Math.round(Core.clamp(track.vol, 0, 1) * 100));
            pushVlq(body, 0);
            body.push(0xb0 | ch, 10, Math.round((Core.clamp(track.pan, -1, 1) + 1) * 63.5));

            const events = noteEvents(track, ch);
            events.sort((a, b) => (a.tick - b.tick) || (a.order - b.order));
            let last = 0;
            events.forEach(event => {
                pushVlq(body, event.tick - last);
                last = event.tick;
                body.push.apply(body, event.bytes);
            });
            pushVlq(body, 0);
            body.push(0xff, 0x2f, 0x00);
            trackChunks.push(body);
        });

        const out = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1,
            (trackChunks.length >> 8) & 0xff, trackChunks.length & 0xff,
            (TICKS >> 8) & 0xff, TICKS & 0xff];
        trackChunks.forEach(body => {
            out.push(0x4d, 0x54, 0x72, 0x6b,
                (body.length >> 24) & 0xff, (body.length >> 16) & 0xff,
                (body.length >> 8) & 0xff, body.length & 0xff);
            out.push.apply(out, body);
        });
        return new Uint8Array(out);
    };


    const readVlq = (bytes, pos) => {
        let value = 0;
        let p = pos;
        for (let i = 0; i < 4; i += 1) {
            const b = bytes[p++];
            value = (value << 7) | (b & 0x7f);
            if (!(b & 0x80)) break;
        }
        return {value, pos: p};
    };

    const parse = input => {
        const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
        if (bytes.length > 20 * 1024 * 1024) throw new Error('MIDI 文件过大');
        if (bytes.length < 14) throw new Error('不是 MIDI 文件');
        const text = String.fromCharCode.apply(null, Array.prototype.slice.call(bytes, 0, 4));
        if (text !== 'MThd') throw new Error('不是 MIDI 文件');
        const headerLen = (bytes[4] << 24) | (bytes[5] << 16) | (bytes[6] << 8) | bytes[7];
        let pos = 8 + headerLen;
        const format = (bytes[8] << 8) | bytes[9];
        const division = ((bytes[12] << 8) | bytes[13]) || 480;
        const parsedTracks = [];
        let bpm = 120;

        while (pos + 8 <= bytes.length) {
            if (parsedTracks.length >= 64) throw new Error('MIDI 轨道过多');
            const id = String.fromCharCode(bytes[pos], bytes[pos + 1], bytes[pos + 2], bytes[pos + 3]);
            const len = (bytes[pos + 4] << 24) | (bytes[pos + 5] << 16) | (bytes[pos + 6] << 8) | bytes[pos + 7];
            pos += 8;
            if (len < 0 || len > bytes.length - pos) throw new Error('MIDI 轨道长度损坏');
            const end = pos + len;
            if (id !== 'MTrk') {
                pos = end;
                continue;
            }
            let p = pos;
            let tick = 0;
            let status = 0;
            let name = '';
            let program = 0;
            const open = {};
            const notes = [];
            let drumChannel = false;
            while (p < end) {
                const delta = readVlq(bytes, p);
                if (delta.pos <= p || delta.pos > end) throw new Error('MIDI 事件损坏');
                tick += delta.value;
                p = delta.pos;
                if (p >= end) throw new Error('MIDI 事件损坏');
                let byte = bytes[p];
                if (byte === 0xff) {
                    p += 1;
                    const type = bytes[p++];
                    const length = readVlq(bytes, p);
                    p = length.pos;
                    const data = bytes.slice(p, p + length.value);
                    if (type === 0x51 && data.length >= 3) {
                        const us = (data[0] << 16) | (data[1] << 8) | data[2];
                        if (format === 1 || bpm === 120) bpm = Math.round(60000000 / us);
                    } else if (type === 0x03) {
                        name = String.fromCharCode.apply(null, Array.prototype.slice.call(data));
                    }
                    p += length.value;
                    continue;
                }
                if (byte === 0xf0 || byte === 0xf7) {
                    p += 1;
                    const length = readVlq(bytes, p);
                    p = length.pos + length.value;
                    continue;
                }
                if (byte & 0x80) {
                    status = byte;
                    p += 1;
                }
                if ((status & 0x0f) === 9) drumChannel = true;
                const high = status & 0xf0;
                if (high === 0x90 || high === 0x80) {
                    const pitch = bytes[p++];
                    const vel = bytes[p++];
                    if (high === 0x90 && vel > 0) {
                        open[pitch] = {start: tick, vel};
                    } else if (open[pitch]) {
                        if (notes.length >= 8000) throw new Error('MIDI 音符过多');
                        notes.push({pitch, start: open[pitch].start, end: tick, vel: open[pitch].vel});
                        delete open[pitch];
                    }
                } else if (high === 0xc0) {
                    program = bytes[p++];
                } else if (high === 0xd0) {
                    p += 1;
                } else {
                    p += 2;
                }
            }
            Object.keys(open).forEach(pitch => {
                notes.push({pitch: Number(pitch), start: open[pitch].start, end: open[pitch].start + division, vel: open[pitch].vel});
            });
            parsedTracks.push({name, program, notes, channelStatus: status, drumChannel});
            pos = end;
        }

        if (pos !== bytes.length) throw new Error('MIDI 文件末尾有多余数据');
        if (!parsedTracks.length) throw new Error('MIDI 里没有轨道');

        const project = Model.createProject({bpm, bars: 8});
        project.bpm = Core.clamp(bpm, 20, 300);
        const notesPerBeat = division;
        let lastBeat = 0;
        const used = parsedTracks.filter(t => t.notes.length);
        (used.length ? used : parsedTracks).forEach((parsed, index) => {
            if (!parsed.notes.length) return;
            const isDrum = parsed.drumChannel;
            const track = Model.addTrack(project, {
                name: parsed.name || ('导入 ' + (index + 1)),
                inst: isDrum ? 'kit' : instFromProgram(parsed.program)
            });
            track.notes = parsed.notes.map(note => Model.makeNote(
                note.pitch, note.start / notesPerBeat,
                Math.max(0.05, (note.end - note.start) / notesPerBeat),
                Core.clamp(note.vel / 127, 0.05, 1)
            ));
            Model.sortNotes(track);
            track.notes.forEach(note => { lastBeat = Math.max(lastBeat, note.start + note.dur); });
        });
        project.bars = Core.clamp(Math.ceil(lastBeat / project.beatsPerBar), 1, 512);
        return project;
    };

    return {TICKS, GM_PROGRAM, write, parse, instFromProgram};
})();


/* 默认曲目：FishishOuO - The Reply（由 MIDI 解析生成） */
const DefaultSong = {"title":"The Reply","author":"FishishOuO","createdAt":1797021567938,"bpm":90,"beatsPerBar":4,"bars":25,"key":{"root":0,"mode":"major"},"master":{"vol":0.85,"pan":0,"fx":[]},"viz":[],"tracks":[{"id":"trk_16agh","name":"导入 1","color":"#4ea1ff","inst":"piano","vol":0.8,"pan":0,"mute":false,"solo":false,"eq":{"low":0,"mid":0,"high":0},"send":0.12,"sendOn":true,"fx":[{"id":"fx_2lefv","type":"filter","on":true,"params":{"mode":"lowpass","freq":18000,"q":0.6,"slope":12}},{"id":"fx_3k172","type":"limiter","on":true,"params":{"threshold":-1.5,"release":0.12,"gain":0}}],"tone":null,"notes":[{"id":"n_6s7dq","pitch":57,"start":16,"dur":3.5,"vel":0.7007874015748031},{"id":"n_523zz","pitch":60,"start":16,"dur":3.5,"vel":0.7007874015748031},{"id":"n_4rt0s","pitch":64,"start":16,"dur":3.5,"vel":0.7007874015748031},{"id":"n_98m43","pitch":59,"start":19.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_802vw","pitch":62,"start":19.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_7p3kt","pitch":65,"start":19.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_ckagb","pitch":57,"start":20,"dur":3.5,"vel":0.7007874015748031},{"id":"n_b3pr9","pitch":60,"start":20,"dur":3.5,"vel":0.7007874015748031},{"id":"n_afg5v","pitch":64,"start":20,"dur":3.5,"vel":0.7007874015748031},{"id":"n_fret8","pitch":52,"start":23.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_e5kgx","pitch":55,"start":23.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_d9ig7","pitch":59,"start":23.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_ik9ca","pitch":53,"start":24,"dur":4,"vel":0.7007874015748031},{"id":"n_h042v","pitch":57,"start":24,"dur":4,"vel":0.7007874015748031},{"id":"n_gmz92","pitch":60,"start":24,"dur":4,"vel":0.7007874015748031},{"id":"n_ln2ec","pitch":57,"start":28,"dur":4,"vel":0.7007874015748031},{"id":"n_kwsul","pitch":60,"start":28,"dur":4,"vel":0.7007874015748031},{"id":"n_je1z6","pitch":64,"start":28,"dur":4,"vel":0.7007874015748031},{"id":"n_owcrw","pitch":57,"start":64,"dur":3.5,"vel":0.7007874015748031},{"id":"n_ngfzw","pitch":60,"start":64,"dur":3.5,"vel":0.7007874015748031},{"id":"n_m6pw5","pitch":64,"start":64,"dur":3.5,"vel":0.7007874015748031},{"id":"n_r5rdx","pitch":59,"start":67.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_q5nnr","pitch":62,"start":67.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_pbx1x","pitch":65,"start":67.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_u2egl","pitch":57,"start":68,"dur":3.5,"vel":0.7007874015748031},{"id":"n_tiglt","pitch":60,"start":68,"dur":3.5,"vel":0.7007874015748031},{"id":"n_shfak","pitch":64,"start":68,"dur":3.5,"vel":0.7007874015748031},{"id":"n_xdhjs","pitch":52,"start":71.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_wyqwn","pitch":55,"start":71.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_vvzqj","pitch":59,"start":71.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_103ib5","pitch":53,"start":72,"dur":4,"vel":0.7007874015748031},{"id":"n_zq4xw","pitch":57,"start":72,"dur":4,"vel":0.7007874015748031},{"id":"n_y6z0e","pitch":60,"start":72,"dur":4,"vel":0.7007874015748031},{"id":"n_133xj8","pitch":57,"start":76,"dur":4,"vel":0.7007874015748031},{"id":"n_12fvpy","pitch":60,"start":76,"dur":4,"vel":0.7007874015748031},{"id":"n_11cv5q","pitch":64,"start":76,"dur":4,"vel":0.7007874015748031},{"id":"n_16786i","pitch":57,"start":80,"dur":3.5,"vel":0.7007874015748031},{"id":"n_1528th","pitch":60,"start":80,"dur":3.5,"vel":0.7007874015748031},{"id":"n_14t3vn","pitch":64,"start":80,"dur":3.5,"vel":0.7007874015748031},{"id":"n_19m0bw","pitch":59,"start":83.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_1854n5","pitch":62,"start":83.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_17jwjv","pitch":65,"start":83.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_1ckezr","pitch":57,"start":84,"dur":3.5,"vel":0.7007874015748031},{"id":"n_1b3lia","pitch":60,"start":84,"dur":3.5,"vel":0.7007874015748031},{"id":"n_1anv24","pitch":64,"start":84,"dur":3.5,"vel":0.7007874015748031},{"id":"n_1fo2rb","pitch":52,"start":87.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_1e8h9g","pitch":55,"start":87.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_1dibgr","pitch":59,"start":87.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_1iqm6k","pitch":53,"start":88,"dur":4,"vel":0.7007874015748031},{"id":"n_1hsitb","pitch":57,"start":88,"dur":4,"vel":0.7007874015748031},{"id":"n_1goka9","pitch":60,"start":88,"dur":4,"vel":0.7007874015748031},{"id":"n_1l8j0l","pitch":57,"start":92,"dur":4,"vel":0.7007874015748031},{"id":"n_1knyk7","pitch":60,"start":92,"dur":4,"vel":0.7007874015748031},{"id":"n_1jjxkm","pitch":64,"start":92,"dur":4,"vel":0.7007874015748031}],"automation":[],"audio":[],"ccLinks":[],"drumPads":[],"drumSamples":{},"clipCuts":[],"clipLoops":[],"clipRegions":[],"channelId":"trk_16agh"},{"id":"trk_1mh2yn","name":"导入 2","color":"#ff7a59","inst":"piano","vol":0.8,"pan":0,"mute":false,"solo":false,"eq":{"low":0,"mid":0,"high":0},"send":0.12,"sendOn":true,"fx":[{"id":"fx_1namt3","type":"filter","on":true,"params":{"mode":"lowpass","freq":18000,"q":0.6,"slope":12}},{"id":"fx_1okqr6","type":"limiter","on":true,"params":{"threshold":-1.5,"release":0.12,"gain":0}}],"tone":null,"notes":[{"id":"n_1pymr6","pitch":77,"start":67.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_1q3vw9","pitch":76,"start":68,"dur":3,"vel":0.7007874015748031},{"id":"n_1r24zm","pitch":71,"start":71.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_1sisn4","pitch":72,"start":72,"dur":3.5,"vel":0.7007874015748031},{"id":"n_1thiap","pitch":77,"start":76,"dur":3.5,"vel":0.7007874015748031},{"id":"n_1uqwx0","pitch":77,"start":83.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_1vls92","pitch":76,"start":84,"dur":3,"vel":0.7007874015748031},{"id":"n_1wka11","pitch":71,"start":87.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_1xey1w","pitch":72,"start":88,"dur":3.5,"vel":0.7007874015748031},{"id":"n_1yx6st","pitch":72,"start":92,"dur":3.5,"vel":0.7007874015748031}],"automation":[],"audio":[],"ccLinks":[],"drumPads":[],"drumSamples":{},"clipCuts":[],"clipLoops":[],"clipRegions":[],"channelId":"trk_1mh2yn"},{"id":"trk_1zbi1e","name":"导入 3","color":"#41d1a7","inst":"piano","vol":0.8,"pan":0,"mute":false,"solo":false,"eq":{"low":0,"mid":0,"high":0},"send":0.12,"sendOn":true,"fx":[{"id":"fx_201x2k","type":"filter","on":true,"params":{"mode":"lowpass","freq":18000,"q":0.6,"slope":12}},{"id":"fx_21uj2k","type":"limiter","on":true,"params":{"threshold":-1.5,"release":0.12,"gain":0}}],"tone":null,"notes":[{"id":"n_24uivd","pitch":57,"start":0,"dur":0.5,"vel":0.7007874015748031},{"id":"n_23lvf2","pitch":60,"start":0,"dur":0.5,"vel":0.7007874015748031},{"id":"n_258zwz","pitch":64,"start":0,"dur":0.5,"vel":0.7007874015748031},{"id":"n_221kvf","pitch":72,"start":0,"dur":0.5,"vel":0.7007874015748031},{"id":"n_26szi8","pitch":79,"start":0.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_27xxqt","pitch":72,"start":1.234375,"dur":0.75,"vel":0.6377952755905512},{"id":"n_28hc7g","pitch":74,"start":2,"dur":0.75,"vel":0.7007874015748031},{"id":"n_2bu7dt","pitch":58,"start":2.75,"dur":0.75,"vel":0.7007874015748031},{"id":"n_2cjlk7","pitch":61,"start":2.75,"dur":0.75,"vel":0.7007874015748031},{"id":"n_2asf6w","pitch":64,"start":2.75,"dur":0.75,"vel":0.7007874015748031},{"id":"n_29u1c1","pitch":76,"start":2.75,"dur":0.75,"vel":0.7007874015748031},{"id":"n_2fbi4y","pitch":59,"start":3.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_2eg4qh","pitch":62,"start":3.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_2d79zu","pitch":65,"start":3.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_2j385k","pitch":57,"start":4,"dur":0.5,"vel":0.7007874015748031},{"id":"n_2is0r9","pitch":60,"start":4,"dur":0.5,"vel":0.7007874015748031},{"id":"n_2h091z","pitch":64,"start":4,"dur":0.5,"vel":0.7007874015748031},{"id":"n_2gz2q7","pitch":72,"start":4,"dur":0.5,"vel":0.7007874015748031},{"id":"n_2kykw1","pitch":79,"start":4.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_2lmb4h","pitch":72,"start":5.25,"dur":0.75,"vel":0.7007874015748031},{"id":"n_2mpcrx","pitch":74,"start":6,"dur":0.75,"vel":0.7007874015748031},{"id":"n_2n78z0","pitch":72,"start":6.75,"dur":0.75,"vel":0.7007874015748031},{"id":"n_2q9nvj","pitch":52,"start":7,"dur":0.5,"vel":0.7007874015748031},{"id":"n_2p4tyz","pitch":56,"start":7,"dur":0.5,"vel":0.7007874015748031},{"id":"n_2oltk1","pitch":60,"start":7,"dur":0.5,"vel":0.7007874015748031},{"id":"n_2rotfk","pitch":52,"start":7.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_2sbuiz","pitch":55,"start":7.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_2t0o6n","pitch":59,"start":7.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_2x6dva","pitch":53,"start":8,"dur":0.5,"vel":0.7007874015748031},{"id":"n_2wjxdi","pitch":57,"start":8,"dur":0.5,"vel":0.7007874015748031},{"id":"n_2v0c7z","pitch":60,"start":8,"dur":0.5,"vel":0.7007874015748031},{"id":"n_2u26zx","pitch":72,"start":8,"dur":0.5,"vel":0.7007874015748031},{"id":"n_2ykpta","pitch":79,"start":8.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_2zwteu","pitch":72,"start":9.25,"dur":0.75,"vel":0.7007874015748031},{"id":"n_30uvpz","pitch":53,"start":10,"dur":0.5,"vel":0.7007874015748031},{"id":"n_31pbn7","pitch":57,"start":10,"dur":0.5,"vel":0.7007874015748031},{"id":"n_32ldds","pitch":60,"start":10,"dur":0.5,"vel":0.7007874015748031},{"id":"n_33p49q","pitch":74,"start":10,"dur":0.75,"vel":0.7007874015748031},{"id":"n_36nb5x","pitch":55,"start":10.75,"dur":0.5,"vel":0.7007874015748031},{"id":"n_35uuvg","pitch":59,"start":10.75,"dur":0.5,"vel":0.7007874015748031},{"id":"n_343gkp","pitch":62,"start":10.75,"dur":0.5,"vel":0.7007874015748031},{"id":"n_37yqdc","pitch":76,"start":10.75,"dur":0.75,"vel":0.7007874015748031},{"id":"n_3bxir6","pitch":53,"start":11.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_3a283b","pitch":57,"start":11.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_39lvuh","pitch":60,"start":11.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_38q0iv","pitch":72,"start":11.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_3f6e4g","pitch":57,"start":12,"dur":0.5,"vel":0.7007874015748031},{"id":"n_3eaama","pitch":60,"start":12,"dur":0.5,"vel":0.7007874015748031},{"id":"n_3dgx7s","pitch":64,"start":12,"dur":0.5,"vel":0.7007874015748031},{"id":"n_3cn0yx","pitch":77,"start":12,"dur":0.5,"vel":0.7007874015748031},{"id":"n_3g5h8q","pitch":76,"start":12.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_3hlq8q","pitch":74,"start":13,"dur":0.5,"vel":0.7007874015748031},{"id":"n_3iq29i","pitch":72,"start":13.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_3jduj1","pitch":71,"start":15,"dur":0.5,"vel":0.7007874015748031},{"id":"n_3kkbfo","pitch":72,"start":15.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_3njhxo","pitch":57,"start":16,"dur":0.5,"vel":0.7007874015748031},{"id":"n_3mcqqm","pitch":60,"start":16,"dur":0.5,"vel":0.7007874015748031},{"id":"n_3ogzn9","pitch":64,"start":16,"dur":0.5,"vel":0.7007874015748031},{"id":"n_3lmswj","pitch":72,"start":16,"dur":0.5,"vel":0.7007874015748031},{"id":"n_3ph4s7","pitch":79,"start":16.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_3qr3jj","pitch":72,"start":17.234375,"dur":0.75,"vel":0.6377952755905512},{"id":"n_3r9u7c","pitch":74,"start":18,"dur":0.75,"vel":0.7007874015748031},{"id":"n_3ugjzs","pitch":58,"start":18.75,"dur":0.75,"vel":0.7007874015748031},{"id":"n_3v0xqn","pitch":61,"start":18.75,"dur":0.75,"vel":0.7007874015748031},{"id":"n_3ted0i","pitch":64,"start":18.75,"dur":0.75,"vel":0.7007874015748031},{"id":"n_3s02hq","pitch":76,"start":18.75,"dur":0.75,"vel":0.7007874015748031},{"id":"n_3y2x1w","pitch":59,"start":19.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_3x1vka","pitch":62,"start":19.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_3wtn45","pitch":65,"start":19.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_42rhjb","pitch":57,"start":20,"dur":0.5,"vel":0.7007874015748031},{"id":"n_41exgh","pitch":60,"start":20,"dur":0.5,"vel":0.7007874015748031},{"id":"n_40k9l7","pitch":64,"start":20,"dur":0.5,"vel":0.7007874015748031},{"id":"n_3zhu87","pitch":72,"start":20,"dur":0.5,"vel":0.7007874015748031},{"id":"n_43z76e","pitch":79,"start":20.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_44sxv5","pitch":72,"start":21.25,"dur":0.75,"vel":0.7007874015748031},{"id":"n_45wpdf","pitch":74,"start":22,"dur":0.75,"vel":0.7007874015748031},{"id":"n_4635ho","pitch":72,"start":22.75,"dur":0.75,"vel":0.7007874015748031},{"id":"n_49y36v","pitch":52,"start":23,"dur":0.5,"vel":0.7007874015748031},{"id":"n_48ipow","pitch":56,"start":23,"dur":0.5,"vel":0.7007874015748031},{"id":"n_47m73k","pitch":60,"start":23,"dur":0.5,"vel":0.7007874015748031},{"id":"n_4ab8gl","pitch":52,"start":23.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_4b9axw","pitch":55,"start":23.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_4cybk8","pitch":59,"start":23.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_4ggm63","pitch":53,"start":24,"dur":0.5,"vel":0.7007874015748031},{"id":"n_4f0q4a","pitch":57,"start":24,"dur":0.5,"vel":0.7007874015748031},{"id":"n_4e3h07","pitch":60,"start":24,"dur":0.5,"vel":0.7007874015748031},{"id":"n_4d26zm","pitch":72,"start":24,"dur":0.5,"vel":0.7007874015748031},{"id":"n_4hiln6","pitch":79,"start":24.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_4icpal","pitch":72,"start":25.25,"dur":0.75,"vel":0.7007874015748031},{"id":"n_4joju9","pitch":53,"start":26,"dur":0.5,"vel":0.7007874015748031},{"id":"n_4kv62m","pitch":57,"start":26,"dur":0.5,"vel":0.7007874015748031},{"id":"n_4lame2","pitch":60,"start":26,"dur":0.5,"vel":0.7007874015748031},{"id":"n_4mjiv3","pitch":74,"start":26,"dur":0.75,"vel":0.7007874015748031},{"id":"n_4ppdfr","pitch":55,"start":26.75,"dur":0.5,"vel":0.7007874015748031},{"id":"n_4ofsum","pitch":59,"start":26.75,"dur":0.5,"vel":0.7007874015748031},{"id":"n_4ngt3f","pitch":62,"start":26.75,"dur":0.5,"vel":0.7007874015748031},{"id":"n_4q4k4y","pitch":76,"start":26.75,"dur":0.75,"vel":0.7007874015748031},{"id":"n_4uxym5","pitch":53,"start":27.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_4tpk53","pitch":57,"start":27.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_4syuhh","pitch":60,"start":27.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_4r4crp","pitch":72,"start":27.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_4yxl66","pitch":57,"start":28,"dur":0.5,"vel":0.7007874015748031},{"id":"n_4xpdwp","pitch":60,"start":28,"dur":0.5,"vel":0.7007874015748031},{"id":"n_4w43z0","pitch":64,"start":28,"dur":0.5,"vel":0.7007874015748031},{"id":"n_4vbxf8","pitch":77,"start":28,"dur":0.5,"vel":0.7007874015748031},{"id":"n_4zk9pv","pitch":76,"start":28.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_50g298","pitch":74,"start":29,"dur":0.5,"vel":0.7007874015748031},{"id":"n_517kjg","pitch":72,"start":29.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_52t81g","pitch":74,"start":30,"dur":0.5,"vel":0.7007874015748031},{"id":"n_53c2jd","pitch":76,"start":30.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_543idn","pitch":71,"start":31,"dur":0.5,"vel":0.7007874015748031},{"id":"n_550111","pitch":72,"start":31.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_58sk1o","pitch":57,"start":32,"dur":0.484375,"vel":0.7007874015748031},{"id":"n_57wiki","pitch":60,"start":32,"dur":0.484375,"vel":0.7007874015748031},{"id":"n_56pwha","pitch":64,"start":32,"dur":0.484375,"vel":0.7007874015748031},{"id":"n_59bg9a","pitch":72,"start":32,"dur":0.5,"vel":0.7007874015748031},{"id":"n_5cyq8c","pitch":52,"start":32.5,"dur":0.484375,"vel":0.7007874015748031},{"id":"n_5bock0","pitch":55,"start":32.5,"dur":0.484375,"vel":0.7007874015748031},{"id":"n_5apaxt","pitch":57,"start":32.5,"dur":0.484375,"vel":0.7007874015748031},{"id":"n_5f2f82","pitch":55,"start":33,"dur":0.484375,"vel":0.7007874015748031},{"id":"n_5emqr6","pitch":60,"start":33,"dur":0.484375,"vel":0.7007874015748031},{"id":"n_5dr6r7","pitch":64,"start":33,"dur":0.484375,"vel":0.7007874015748031},{"id":"n_5g5lqm","pitch":79,"start":33.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_5jnchg","pitch":48,"start":34.5,"dur":0.484375,"vel":0.7007874015748031},{"id":"n_5i6l4s","pitch":53,"start":34.5,"dur":0.484375,"vel":0.7007874015748031},{"id":"n_5ht0zg","pitch":57,"start":34.5,"dur":0.484375,"vel":0.7007874015748031},{"id":"n_5k4n6u","pitch":72,"start":34.5,"dur":0.5,"vel":0.6377952755905512},{"id":"n_5l1itn","pitch":74,"start":35.25,"dur":0.5,"vel":0.7007874015748031},{"id":"n_5m6u59","pitch":76,"start":36,"dur":0.5,"vel":0.7007874015748031},{"id":"n_5pef5i","pitch":57,"start":40,"dur":0.484375,"vel":0.7007874015748031},{"id":"n_5o1053","pitch":60,"start":40,"dur":0.484375,"vel":0.7007874015748031},{"id":"n_5nmkfp","pitch":64,"start":40,"dur":0.484375,"vel":0.7007874015748031},{"id":"n_5qroax","pitch":72,"start":40,"dur":0.5,"vel":0.7007874015748031},{"id":"n_5tcpxy","pitch":52,"start":40.5,"dur":0.484375,"vel":0.7007874015748031},{"id":"n_5s8drr","pitch":55,"start":40.5,"dur":0.484375,"vel":0.7007874015748031},{"id":"n_5r2nr5","pitch":57,"start":40.5,"dur":0.484375,"vel":0.7007874015748031},{"id":"n_5w0c15","pitch":55,"start":41,"dur":0.484375,"vel":0.7007874015748031},{"id":"n_5vu4ub","pitch":60,"start":41,"dur":0.484375,"vel":0.7007874015748031},{"id":"n_5utvy7","pitch":64,"start":41,"dur":0.484375,"vel":0.7007874015748031},{"id":"n_5xfpxt","pitch":79,"start":41.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_60b1if","pitch":48,"start":42.5,"dur":0.484375,"vel":0.7007874015748031},{"id":"n_5zbmm4","pitch":53,"start":42.5,"dur":0.484375,"vel":0.7007874015748031},{"id":"n_5ynlfr","pitch":57,"start":42.5,"dur":0.484375,"vel":0.7007874015748031},{"id":"n_618eno","pitch":72,"start":42.5,"dur":0.5,"vel":0.6377952755905512},{"id":"n_62djyr","pitch":74,"start":43.25,"dur":0.5,"vel":0.7007874015748031},{"id":"n_634329","pitch":72,"start":44,"dur":0.5,"vel":0.7007874015748031},{"id":"n_66scuo","pitch":57,"start":48,"dur":0.484375,"vel":0.7007874015748031},{"id":"n_656p8e","pitch":60,"start":48,"dur":0.484375,"vel":0.7007874015748031},{"id":"n_640nu9","pitch":64,"start":48,"dur":0.484375,"vel":0.7007874015748031},{"id":"n_6779cb","pitch":72,"start":48,"dur":0.5,"vel":0.7007874015748031},{"id":"n_6a3ays","pitch":52,"start":48.5,"dur":0.484375,"vel":0.7007874015748031},{"id":"n_69g8bw","pitch":55,"start":48.5,"dur":0.484375,"vel":0.7007874015748031},{"id":"n_6813wq","pitch":57,"start":48.5,"dur":0.484375,"vel":0.7007874015748031},{"id":"n_6dn8yc","pitch":55,"start":49,"dur":0.484375,"vel":0.7007874015748031},{"id":"n_6clmec","pitch":60,"start":49,"dur":0.484375,"vel":0.7007874015748031},{"id":"n_6bgmul","pitch":64,"start":49,"dur":0.484375,"vel":0.7007874015748031},{"id":"n_6ed031","pitch":79,"start":49.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_6hujv3","pitch":48,"start":50.5,"dur":0.484375,"vel":0.7007874015748031},{"id":"n_6gulik","pitch":53,"start":50.5,"dur":0.484375,"vel":0.7007874015748031},{"id":"n_6f1kgc","pitch":57,"start":50.5,"dur":0.484375,"vel":0.7007874015748031},{"id":"n_6isu41","pitch":72,"start":50.5,"dur":0.5,"vel":0.6377952755905512},{"id":"n_6jsm5o","pitch":74,"start":51.25,"dur":0.5,"vel":0.7007874015748031},{"id":"n_6krf1i","pitch":76,"start":52,"dur":0.5,"vel":0.7007874015748031},{"id":"n_6nuyh7","pitch":57,"start":56,"dur":0.484375,"vel":0.7007874015748031},{"id":"n_6mqh1i","pitch":60,"start":56,"dur":0.484375,"vel":0.7007874015748031},{"id":"n_6ljzqu","pitch":64,"start":56,"dur":0.484375,"vel":0.7007874015748031},{"id":"n_6o24xy","pitch":72,"start":56,"dur":0.5,"vel":0.7007874015748031},{"id":"n_6r0exz","pitch":52,"start":56.5,"dur":0.484375,"vel":0.7007874015748031},{"id":"n_6qrjpe","pitch":55,"start":56.5,"dur":0.484375,"vel":0.7007874015748031},{"id":"n_6pnhsw","pitch":57,"start":56.5,"dur":0.484375,"vel":0.7007874015748031},{"id":"n_6u9wpz","pitch":55,"start":57,"dur":0.484375,"vel":0.7007874015748031},{"id":"n_6tahj9","pitch":60,"start":57,"dur":0.484375,"vel":0.7007874015748031},{"id":"n_6sabmb","pitch":64,"start":57,"dur":0.484375,"vel":0.7007874015748031},{"id":"n_6vi4su","pitch":79,"start":57.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_6ytua4","pitch":48,"start":58.5,"dur":0.484375,"vel":0.7007874015748031},{"id":"n_6xgqyg","pitch":53,"start":58.5,"dur":0.484375,"vel":0.7007874015748031},{"id":"n_6w67us","pitch":57,"start":58.5,"dur":0.484375,"vel":0.7007874015748031},{"id":"n_6zympo","pitch":72,"start":58.5,"dur":0.5,"vel":0.6377952755905512},{"id":"n_70f8yp","pitch":74,"start":59.25,"dur":0.5,"vel":0.7007874015748031},{"id":"n_71u6kp","pitch":72,"start":60,"dur":0.5,"vel":0.7007874015748031},{"id":"n_742lnu","pitch":57,"start":64,"dur":0.5,"vel":0.7007874015748031},{"id":"n_7352b9","pitch":60,"start":64,"dur":0.5,"vel":0.7007874015748031},{"id":"n_75u48w","pitch":64,"start":64,"dur":0.5,"vel":0.7007874015748031},{"id":"n_72a9mk","pitch":72,"start":64,"dur":0.5,"vel":0.7007874015748031},{"id":"n_76s3r6","pitch":79,"start":64.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_77wj4c","pitch":72,"start":65.234375,"dur":0.75,"vel":0.6377952755905512},{"id":"n_78uqat","pitch":74,"start":66,"dur":0.75,"vel":0.7007874015748031},{"id":"n_7bu74z","pitch":58,"start":66.75,"dur":0.75,"vel":0.7007874015748031},{"id":"n_7ce1ae","pitch":61,"start":66.75,"dur":0.75,"vel":0.7007874015748031},{"id":"n_7aepsa","pitch":64,"start":66.75,"dur":0.75,"vel":0.7007874015748031},{"id":"n_79iab6","pitch":76,"start":66.75,"dur":0.75,"vel":0.7007874015748031},{"id":"n_7fxdom","pitch":59,"start":67.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_7ed90w","pitch":62,"start":67.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_7dhpvv","pitch":65,"start":67.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_7jn13b","pitch":57,"start":68,"dur":0.5,"vel":0.7007874015748031},{"id":"n_7if59k","pitch":60,"start":68,"dur":0.5,"vel":0.7007874015748031},{"id":"n_7hd5ad","pitch":64,"start":68,"dur":0.5,"vel":0.7007874015748031},{"id":"n_7gwuzw","pitch":72,"start":68,"dur":0.5,"vel":0.7007874015748031},{"id":"n_7koeh5","pitch":79,"start":68.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_7ly6qc","pitch":72,"start":69.25,"dur":0.75,"vel":0.7007874015748031},{"id":"n_7m6g79","pitch":74,"start":70,"dur":0.75,"vel":0.7007874015748031},{"id":"n_7nukhu","pitch":72,"start":70.75,"dur":0.75,"vel":0.7007874015748031},{"id":"n_7qoefn","pitch":52,"start":71,"dur":0.5,"vel":0.7007874015748031},{"id":"n_7pjld8","pitch":56,"start":71,"dur":0.5,"vel":0.7007874015748031},{"id":"n_7osymi","pitch":60,"start":71,"dur":0.5,"vel":0.7007874015748031},{"id":"n_7rphss","pitch":52,"start":71.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_7s3rsj","pitch":55,"start":71.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_7txpap","pitch":59,"start":71.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_7xtr32","pitch":53,"start":72,"dur":0.5,"vel":0.7007874015748031},{"id":"n_7w0weq","pitch":57,"start":72,"dur":0.5,"vel":0.7007874015748031},{"id":"n_7vm9x5","pitch":60,"start":72,"dur":0.5,"vel":0.7007874015748031},{"id":"n_7ugbns","pitch":72,"start":72,"dur":0.5,"vel":0.7007874015748031},{"id":"n_7yn3zu","pitch":79,"start":72.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_7z2w6r","pitch":72,"start":73.25,"dur":0.75,"vel":0.7007874015748031},{"id":"n_80i0pj","pitch":53,"start":74,"dur":0.5,"vel":0.7007874015748031},{"id":"n_81t4gj","pitch":57,"start":74,"dur":0.5,"vel":0.7007874015748031},{"id":"n_82stne","pitch":60,"start":74,"dur":0.5,"vel":0.7007874015748031},{"id":"n_839vso","pitch":74,"start":74,"dur":0.75,"vel":0.7007874015748031},{"id":"n_867t5n","pitch":55,"start":74.75,"dur":0.5,"vel":0.7007874015748031},{"id":"n_857dt7","pitch":59,"start":74.75,"dur":0.5,"vel":0.7007874015748031},{"id":"n_84fdgi","pitch":62,"start":74.75,"dur":0.5,"vel":0.7007874015748031},{"id":"n_870s45","pitch":76,"start":74.75,"dur":0.75,"vel":0.7007874015748031},{"id":"n_8bx9ri","pitch":53,"start":75.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_8andu4","pitch":57,"start":75.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_89y2hq","pitch":60,"start":75.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_8832yi","pitch":72,"start":75.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_8fc944","pitch":57,"start":76,"dur":0.5,"vel":0.7007874015748031},{"id":"n_8exj8u","pitch":60,"start":76,"dur":0.5,"vel":0.7007874015748031},{"id":"n_8dmmng","pitch":64,"start":76,"dur":0.5,"vel":0.7007874015748031},{"id":"n_8ckk93","pitch":77,"start":76,"dur":0.5,"vel":0.7007874015748031},{"id":"n_8gmh00","pitch":76,"start":76.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_8h9il5","pitch":74,"start":77,"dur":0.5,"vel":0.7007874015748031},{"id":"n_8ic1n4","pitch":72,"start":77.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_8jyasa","pitch":71,"start":79,"dur":0.5,"vel":0.7007874015748031},{"id":"n_8kqtk9","pitch":72,"start":79.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_8ns1pd","pitch":57,"start":80,"dur":0.5,"vel":0.7007874015748031},{"id":"n_8mn014","pitch":60,"start":80,"dur":0.5,"vel":0.7007874015748031},{"id":"n_8o7j6e","pitch":64,"start":80,"dur":0.5,"vel":0.7007874015748031},{"id":"n_8l8e6h","pitch":72,"start":80,"dur":0.5,"vel":0.7007874015748031},{"id":"n_8ptuko","pitch":79,"start":80.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_8qg5a1","pitch":72,"start":81.234375,"dur":0.75,"vel":0.6377952755905512},{"id":"n_8rdv6c","pitch":74,"start":82,"dur":0.75,"vel":0.7007874015748031},{"id":"n_8u5pw0","pitch":58,"start":82.75,"dur":0.75,"vel":0.7007874015748031},{"id":"n_8vger3","pitch":61,"start":82.75,"dur":0.75,"vel":0.7007874015748031},{"id":"n_8ty7v3","pitch":64,"start":82.75,"dur":0.75,"vel":0.7007874015748031},{"id":"n_8srjk2","pitch":76,"start":82.75,"dur":0.75,"vel":0.7007874015748031},{"id":"n_8yvknj","pitch":59,"start":83.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_8xslfu","pitch":62,"start":83.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_8wcbgt","pitch":65,"start":83.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_92kzqg","pitch":57,"start":84,"dur":0.5,"vel":0.7007874015748031},{"id":"n_912ecz","pitch":60,"start":84,"dur":0.5,"vel":0.7007874015748031},{"id":"n_90xj5l","pitch":64,"start":84,"dur":0.5,"vel":0.7007874015748031},{"id":"n_8z3or0","pitch":72,"start":84,"dur":0.5,"vel":0.7007874015748031},{"id":"n_93kgcv","pitch":79,"start":84.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_946ndu","pitch":72,"start":85.25,"dur":0.75,"vel":0.7007874015748031},{"id":"n_95vseg","pitch":74,"start":86,"dur":0.75,"vel":0.7007874015748031},{"id":"n_96goy0","pitch":72,"start":86.75,"dur":0.75,"vel":0.7007874015748031},{"id":"n_99jwa9","pitch":52,"start":87,"dur":0.5,"vel":0.7007874015748031},{"id":"n_984c6m","pitch":56,"start":87,"dur":0.5,"vel":0.7007874015748031},{"id":"n_97lv4m","pitch":60,"start":87,"dur":0.5,"vel":0.7007874015748031},{"id":"n_9alrwy","pitch":52,"start":87.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_9bq350","pitch":55,"start":87.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_9cqq34","pitch":59,"start":87.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_9gy9u3","pitch":53,"start":88,"dur":0.5,"vel":0.7007874015748031},{"id":"n_9ff45n","pitch":57,"start":88,"dur":0.5,"vel":0.7007874015748031},{"id":"n_9eu5up","pitch":60,"start":88,"dur":0.5,"vel":0.7007874015748031},{"id":"n_9dvdik","pitch":72,"start":88,"dur":0.5,"vel":0.7007874015748031},{"id":"n_9hzn86","pitch":79,"start":88.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_9itzwn","pitch":72,"start":89.25,"dur":0.75,"vel":0.7007874015748031},{"id":"n_9jsqkl","pitch":53,"start":90,"dur":0.5,"vel":0.7007874015748031},{"id":"n_9k9s14","pitch":57,"start":90,"dur":0.5,"vel":0.7007874015748031},{"id":"n_9l2yxs","pitch":60,"start":90,"dur":0.5,"vel":0.7007874015748031},{"id":"n_9mk97i","pitch":74,"start":90,"dur":0.75,"vel":0.7007874015748031},{"id":"n_9pq8ps","pitch":55,"start":90.75,"dur":0.5,"vel":0.7007874015748031},{"id":"n_9oqyo7","pitch":59,"start":90.75,"dur":0.5,"vel":0.7007874015748031},{"id":"n_9nsn3v","pitch":62,"start":90.75,"dur":0.5,"vel":0.7007874015748031},{"id":"n_9q3zum","pitch":76,"start":90.75,"dur":0.75,"vel":0.7007874015748031},{"id":"n_9utc3z","pitch":53,"start":91.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_9ten95","pitch":57,"start":91.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_9s4ltw","pitch":60,"start":91.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_9rs0at","pitch":72,"start":91.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_9yhbz7","pitch":57,"start":92,"dur":0.5,"vel":0.7007874015748031},{"id":"n_9xwwce","pitch":60,"start":92,"dur":0.5,"vel":0.7007874015748031},{"id":"n_9wc7i4","pitch":64,"start":92,"dur":0.5,"vel":0.7007874015748031},{"id":"n_9vdm6d","pitch":77,"start":92,"dur":0.5,"vel":0.7007874015748031},{"id":"n_9zdz70","pitch":76,"start":92.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_a0fc6w","pitch":74,"start":93,"dur":0.5,"vel":0.7007874015748031},{"id":"n_a150kk","pitch":72,"start":93.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_a2dqvu","pitch":74,"start":94,"dur":0.5,"vel":0.7007874015748031},{"id":"n_a32uvk","pitch":76,"start":94.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_a4mccy","pitch":71,"start":95,"dur":0.5,"vel":0.7007874015748031},{"id":"n_a5ji5b","pitch":72,"start":95.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_a8r9ix","pitch":57,"start":96,"dur":0.5,"vel":0.7007874015748031},{"id":"n_a7sf2d","pitch":60,"start":96,"dur":0.5,"vel":0.7007874015748031},{"id":"n_a9osv7","pitch":64,"start":96,"dur":0.5,"vel":0.7007874015748031},{"id":"n_a6snac","pitch":72,"start":96,"dur":0.5,"vel":0.7007874015748031},{"id":"n_aap3rq","pitch":79,"start":96.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_abm02h","pitch":72,"start":97.234375,"dur":0.75,"vel":0.6377952755905512},{"id":"n_aem0np","pitch":60,"start":98,"dur":0.5,"vel":0.7007874015748031},{"id":"n_ad4afe","pitch":64,"start":98,"dur":0.5,"vel":0.7007874015748031},{"id":"n_aca186","pitch":67,"start":98,"dur":0.5,"vel":0.7007874015748031},{"id":"n_af8397","pitch":76,"start":98,"dur":0.75,"vel":0.7007874015748031},{"id":"n_agblvm","pitch":72,"start":98.75,"dur":0.75,"vel":0.7007874015748031}],"automation":[],"audio":[],"ccLinks":[],"drumPads":[],"drumSamples":{},"clipCuts":[],"clipLoops":[],"clipRegions":[],"channelId":"trk_1zbi1e"},{"id":"trk_ahtlf0","name":"导入 4","color":"#c084fc","inst":"piano","vol":0.8,"pan":0,"mute":false,"solo":false,"eq":{"low":0,"mid":0,"high":0},"send":0.12,"sendOn":true,"fx":[{"id":"fx_aij8yx","type":"filter","on":true,"params":{"mode":"lowpass","freq":18000,"q":0.6,"slope":12}},{"id":"fx_ajmxu3","type":"limiter","on":true,"params":{"threshold":-1.5,"release":0.12,"gain":0}}],"tone":null,"notes":[{"id":"n_ak906t","pitch":72,"start":36.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_albgbk","pitch":74,"start":37,"dur":0.5,"vel":0.7007874015748031},{"id":"n_amvz8x","pitch":76,"start":37.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_ana2ji","pitch":79,"start":38,"dur":0.5,"vel":0.7007874015748031},{"id":"n_aowo9m","pitch":72,"start":38.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_apkx8t","pitch":74,"start":39,"dur":0.5,"vel":0.7007874015748031},{"id":"n_aqgk25","pitch":76,"start":39.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_arubqp","pitch":72,"start":44.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_asmd57","pitch":74,"start":45,"dur":0.5,"vel":0.7007874015748031},{"id":"n_atahxe","pitch":76,"start":45.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_au1koe","pitch":79,"start":46,"dur":0.5,"vel":0.7007874015748031},{"id":"n_avhw7x","pitch":76,"start":46.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_aw96j9","pitch":74,"start":47,"dur":0.5,"vel":0.7007874015748031},{"id":"n_axdli3","pitch":72,"start":47.5,"dur":0.484375,"vel":0.7007874015748031},{"id":"n_ayctp0","pitch":72,"start":52.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_azqshx","pitch":74,"start":53,"dur":0.5,"vel":0.7007874015748031},{"id":"n_b0qjtx","pitch":76,"start":53.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_b1tpqh","pitch":79,"start":54,"dur":0.5,"vel":0.7007874015748031},{"id":"n_b2l92s","pitch":72,"start":54.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_b3a9ly","pitch":74,"start":55,"dur":0.5,"vel":0.7007874015748031},{"id":"n_b4bfvr","pitch":76,"start":55.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_b55qf3","pitch":72,"start":60.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_b61de9","pitch":74,"start":61,"dur":0.5,"vel":0.7007874015748031},{"id":"n_b7xb1j","pitch":76,"start":61.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_b8yqvb","pitch":79,"start":62,"dur":0.5,"vel":0.7007874015748031},{"id":"n_b972f9","pitch":76,"start":62.5,"dur":0.5,"vel":0.7007874015748031},{"id":"n_bac203","pitch":74,"start":63,"dur":0.5,"vel":0.7007874015748031},{"id":"n_bb4hv1","pitch":72,"start":63.5,"dur":0.484375,"vel":0.7007874015748031}],"automation":[],"audio":[],"ccLinks":[],"drumPads":[],"drumSamples":{},"clipCuts":[],"clipLoops":[],"clipRegions":[],"channelId":"trk_ahtlf0"},{"id":"trk_bco713","name":"导入 5","color":"#ffd166","inst":"piano","vol":0.8,"pan":0,"mute":false,"solo":false,"eq":{"low":0,"mid":0,"high":0},"send":0.12,"sendOn":true,"fx":[{"id":"fx_bdc171","type":"filter","on":true,"params":{"mode":"lowpass","freq":18000,"q":0.6,"slope":12}},{"id":"fx_becowe","type":"limiter","on":true,"params":{"threshold":-1.5,"release":0.12,"gain":0}}],"tone":null,"notes":[{"id":"n_bflg1g","pitch":72,"start":99,"dur":0.5,"vel":0.7007874015748031}],"automation":[],"audio":[],"ccLinks":[],"drumPads":[],"drumSamples":{},"clipCuts":[],"clipLoops":[],"clipRegions":[],"channelId":"trk_bco713"}]};


/* GMW · WAV 编码：把 AudioBuffer 写成 16/24 bit PCM */
const Wav = (() => {
    const writeAscii = (view, offset, text) => {
        for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
    };

    const encode = (channels, sampleRate, options) => {
        const opts = options || {};
        const bitDepth = opts.bitDepth === 24 ? 24 : 16;
        const list = channels.filter(Boolean);
        if (!list.length) throw new Error('没有可写入的音频通道');
        const frames = list[0].length;
        const channelCount = list.length;
        const bytesPerSample = bitDepth / 8;
        const dataSize = frames * channelCount * bytesPerSample;
        const buffer = new ArrayBuffer(44 + dataSize);
        const view = new DataView(buffer);

        writeAscii(view, 0, 'RIFF');
        view.setUint32(4, 36 + dataSize, true);
        writeAscii(view, 8, 'WAVE');
        writeAscii(view, 12, 'fmt ');
        view.setUint32(16, 16, true);
        view.setUint16(20, 1, true);
        view.setUint16(22, channelCount, true);
        view.setUint32(24, sampleRate, true);
        view.setUint32(28, sampleRate * channelCount * bytesPerSample, true);
        view.setUint16(32, channelCount * bytesPerSample, true);
        view.setUint16(34, bitDepth, true);
        writeAscii(view, 36, 'data');
        view.setUint32(40, dataSize, true);

        const clamp = v => (v > 1 ? 1 : v < -1 ? -1 : v);
        let offset = 44;
        for (let frame = 0; frame < frames; frame += 1) {
            for (let channel = 0; channel < channelCount; channel += 1) {
                const sample = clamp(list[channel][frame] || 0);
                if (bitDepth === 16) {
                    view.setInt16(offset, Math.round(sample * 32767), true);
                    offset += 2;
                } else {
                    const value = Math.round(sample * 8388607);
                    view.setUint8(offset, value & 0xff);
                    view.setUint8(offset + 1, (value >> 8) & 0xff);
                    view.setUint8(offset + 2, (value >> 16) & 0xff);
                    offset += 3;
                }
            }
        }
        return new Uint8Array(buffer);
    };

    return {encode};
})();


/* GMW · 采样仓库：字节存 IndexedDB，内存里留一份给播放用 */
const Samples = (() => {
    const memory = new Map();
    let dbPromise = null;

    const open = () => {
        if (dbPromise) return dbPromise;
        dbPromise = new Promise(resolve => {
            if (typeof indexedDB === 'undefined') {
                resolve(null);
                return;
            }
            let request;
            try {
                request = indexedDB.open('gmw-samples', 1);
            } catch (error) {
                resolve(null);
                return;
            }
            request.onupgradeneeded = () => {
                const db = request.result;
                if (!db.objectStoreNames.contains('samples')) db.createObjectStore('samples');
            };
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => resolve(null);
        });
        return dbPromise;
    };

    const put = async (id, bytes, name) => {
        memory.set(id, {bytes, name});
        const db = await open();
        if (!db) return false;
        return new Promise(resolve => {
            try {
                const tx = db.transaction('samples', 'readwrite');
                tx.objectStore('samples').put({bytes, name}, id);
                tx.oncomplete = () => resolve(true);
                tx.onerror = () => resolve(false);
            } catch (error) {
                resolve(false);
            }
        });
    };

    const get = async id => {
        if (memory.has(id)) return memory.get(id);
        const db = await open();
        if (!db) return null;
        return new Promise(resolve => {
            try {
                const tx = db.transaction('samples', 'readonly');
                const request = tx.objectStore('samples').get(id);
                request.onsuccess = () => {
                    const record = request.result || null;
                    if (record) memory.set(id, record);
                    resolve(record);
                };
                request.onerror = () => resolve(null);
            } catch (error) {
                resolve(null);
            }
        });
    };

    const has = id => memory.has(id);

    const peaksOf = (buffer, count) => {
        const size = count || 256;
        const peaks = new Array(size).fill(0);
        if (!buffer || !buffer.getChannelData) return peaks;
        const length = buffer.length;
        const step = Math.max(1, Math.floor(length / size));
        const channel = buffer.getChannelData(0);
        for (let i = 0; i < size; i += 1) {
            let peak = 0;
            const start = i * step;
            const end = Math.min(length, start + step);
            for (let j = start; j < end; j += 1) peak = Math.max(peak, Math.abs(channel[j] || 0));
            peaks[i] = Math.min(1, peak);
        }
        return peaks;
    };

    return {put, get, has, peaksOf};
})();


/* GMW · 最小 ZIP 读写：只用 store（不压缩），足够打包 project.json + audio */
const Zip = (() => {
    const table = (() => {
        const out = new Uint32Array(256);
        for (let i = 0; i < 256; i += 1) {
            let c = i;
            for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
            out[i] = c >>> 0;
        }
        return out;
    })();
    const crc32 = bytes => {
        let c = 0xffffffff;
        for (let i = 0; i < bytes.length; i += 1) c = table[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
        return (c ^ 0xffffffff) >>> 0;
    };
    const encoder = () => new TextEncoder();
    const decoder = () => new TextDecoder();

    const build = entries => {
        const enc = encoder();
        const chunks = [];
        const central = [];
        let offset = 0;
        const put = bytes => { chunks.push(bytes); offset += bytes.length; };
        const u16 = value => [value & 0xff, (value >>> 8) & 0xff];
        const u32 = value => [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff];
        entries.forEach(entry => {
            const name = enc.encode(entry.name);
            const data = entry.bytes instanceof Uint8Array ? entry.bytes : new Uint8Array(entry.bytes);
            const crc = crc32(data);
            const local = new Uint8Array([
                0x50, 0x4b, 0x03, 0x04,
                ...u16(20), ...u16(0x800), ...u16(0), ...u16(0), ...u16(0),
                ...u32(crc), ...u32(data.length), ...u32(data.length),
                ...u16(name.length), ...u16(0)
            ]);
            put(local); put(name); put(data);
            central.push({name: entry.name, crc, size: data.length, offset: offset - data.length - name.length - local.length});
        });
        const cdStart = offset;
        let cdSize = 0;
        central.forEach(item => {
            const name = encoder().encode(item.name);
            const header = new Uint8Array([
                0x50, 0x4b, 0x01, 0x02,
                ...u16(20), ...u16(20), ...u16(0x800), ...u16(0), ...u16(0), ...u16(0),
                ...u32(item.crc), ...u32(item.size), ...u32(item.size),
                ...u16(name.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0),
                ...u32(0), ...u32(item.offset)
            ]);
            put(header); put(name);
            cdSize += header.length + name.length;
        });
        const eocd = new Uint8Array([
            0x50, 0x4b, 0x05, 0x06, 0, 0, 0, 0,
            ...u16(entries.length), ...u16(entries.length),
            ...u32(cdSize), ...u32(cdStart), ...u16(0)
        ]);
        put(eocd);
        const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
        const out = new Uint8Array(total);
        let at = 0;
        chunks.forEach(chunk => { out.set(chunk, at); at += chunk.length; });
        return out;
    };

    const parse = bytes => {
        const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
        const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
        let eocd = -1;
        for (let i = data.length - 22; i >= Math.max(0, data.length - 65557); i -= 1) {
            if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
        }
        if (eocd < 0) throw new Error('不是有效的 ZIP 文件');
        const count = view.getUint16(eocd + 10, true);
        if (count > 1000) throw new Error('ZIP 条目过多');
        let at = view.getUint32(eocd + 16, true);
        if (at < 0 || at + 46 > data.length) throw new Error('ZIP 中央目录损坏');
        const entries = [];
        for (let index = 0; index < count; index += 1) {
            if (at + 46 > data.length || view.getUint32(at, true) !== 0x02014b50) throw new Error('ZIP 中央目录损坏');
            const method = view.getUint16(at + 10, true);
            const size = view.getUint32(at + 24, true);
            const nameLen = view.getUint16(at + 28, true);
            const extraLen = view.getUint16(at + 30, true);
            const commentLen = view.getUint16(at + 32, true);
            const localOffset = view.getUint32(at + 42, true);
            const crc = view.getUint32(at + 16, true);
            if (at + 46 + nameLen > data.length) throw new Error('ZIP 中央目录损坏');
            const name = decoder().decode(data.subarray(at + 46, at + 46 + nameLen));
            if (localOffset < 0 || localOffset + 30 > data.length || view.getUint32(localOffset, true) !== 0x04034b50) throw new Error('ZIP 文件头损坏');
            const localNameLen = view.getUint16(localOffset + 26, true);
            const localExtraLen = view.getUint16(localOffset + 28, true);
            const start = localOffset + 30 + localNameLen + localExtraLen;
            if (method !== 0) throw new Error('只支持未压缩的 ZIP 条目：' + name);
            if (start < 0 || start + size > data.length) throw new Error('ZIP 条目损坏');
            const payload = data.slice(start, start + size);
            if (crc32(payload) !== crc) throw new Error('ZIP 校验失败');
            entries.push({name, bytes: payload});
            at += 46 + nameLen + extraLen + commentLen;
            if (at > data.length) throw new Error('ZIP 中央目录损坏');
        }
        return entries;
    };

    return {build, parse, crc32};
})();


/* GMW · 音频引擎：合成器、鼓机、混音总线、播放调度、离线渲染 */
const Engine = (() => {
    const audioPlaybackRate = clip => Math.pow(2, Core.clamp(Number(clip.pitch) || 0, -24, 24) / 12) * Core.clamp(Number(clip.speed) || 1, 0.25, 4);

    const soloEffectIds = project => {
        const ids = new Set();
        const byId = new Map((project.tracks || []).map(track => [track.id, track]));
        const add = id => {
            if (!id || ids.has(id)) return;
            const track = byId.get(id);
            if (!track || Model.trackType(track) !== 'effect') return;
            ids.add(id);
            if (track.routeTo && track.routeTo !== 'master') add(track.routeTo);
            (track.sends || []).forEach(send => {
                if (send && send.on !== false && send.targetId) add(send.targetId);
            });
        };
        (project.tracks || []).filter(track => track.solo).forEach(track => {
            if (track.routeTo && track.routeTo !== 'master') add(track.routeTo);
            (track.sends || []).forEach(send => {
                if (send && send.on !== false && send.targetId) add(send.targetId);
            });
        });
        return ids;
    };

    const soloRoutePlan = (project, failedSolo) => {
        const plan = Model.routePlan(project);
        if (!failedSolo || !failedSolo.size) return plan;
        const byId = new Map((project.tracks || []).map(track => [track.id, track]));
        failedSolo.forEach(id => {
            const entry = plan.routes.get(id);
            if (!entry) return;
            if (entry.direct && entry.direct !== 'master') {
                const target = byId.get(entry.direct);
                if (target && Model.trackType(target) === 'effect' && !target.solo) entry.direct = null;
            }
            entry.sends = (entry.sends || []).filter(send => {
                const target = byId.get(send && send.targetId);
                return !(target && Model.trackType(target) === 'effect' && !target.solo);
            });
        });
        return plan;
    };

    const routeHasOutput = plan => {
        const ids = new Set();
        (plan.routes || new Map()).forEach((entry, id) => {
            if (entry && (entry.direct || (entry.sends && entry.sends.length))) ids.add(id);
        });
        return ids;
    };

    const automationSegments = (clips, from, to) => {
        if (!clips.length) return [{start: from, end: to, active: true}];
        const boundaries = new Set([from, to]);
        clips.forEach(clip => {
            if (clip.start > from && clip.start < to) boundaries.add(clip.start);
            if (clip.end > from && clip.end < to) boundaries.add(clip.end);
        });
        const ordered = Array.from(boundaries).sort((a, b) => a - b);
        const segments = [];
        for (let i = 1; i < ordered.length; i += 1) {
            const start = ordered[i - 1];
            const end = ordered[i];
            const active = clips.some(clip => clip.start < end && clip.end > start);
            const previous = segments[segments.length - 1];
            if (previous && previous.active === active) previous.end = end;
            else segments.push({start, end, active});
        }
        return segments;
    };

    const INSTRUMENTS = {
        piano: {name: '钢琴', group: '键盘', kind: 'synth', gm: 0, osc: 'triangle', filter: {freq: 4200, q: 0.7}, env: {a: 0.004, d: 0.6, s: 0.2, r: 0.45}, gain: 0.9},
        epiano: {name: '电钢琴', group: '键盘', kind: 'fm', gm: 4, ratio: 3, index: 1.6, env: {a: 0.004, d: 1.1, s: 0.12, r: 0.7}, filter: {freq: 6000, q: 0.5}, gain: 0.55},
        organ: {name: '风琴', group: '键盘', kind: 'synth', gm: 19, osc: 'sine', partials: [1, 2, 3], filter: {freq: 3000, q: 0.4}, env: {a: 0.02, d: 0.05, s: 0.9, r: 0.12}, gain: 0.55},
        bell: {name: '钟琴', group: '键盘', kind: 'fm', gm: 14, ratio: 3.5, index: 2.4, env: {a: 0.002, d: 1.6, s: 0, r: 1.1}, filter: {freq: 9000, q: 0.2}, gain: 0.45},
        guitar: {name: '吉他', group: '弹拨', kind: 'synth', gm: 25, osc: 'sawtooth', pluck: true, filter: {freq: 1400, q: 1.2, envAmount: 4}, env: {a: 0.002, d: 0.5, s: 0, r: 0.35}, gain: 0.6},
        strings: {name: '弦乐', group: '管弦', kind: 'synth', gm: 48, osc: 'sawtooth', detune: 7, voices: 2, filter: {freq: 3200, q: 0.6}, env: {a: 0.18, d: 0.25, s: 0.75, r: 0.5}, gain: 0.5},
        pad: {name: '氛围垫音', group: '合成', kind: 'synth', gm: 89, osc: 'sawtooth', detune: 10, voices: 2, filter: {freq: 1600, q: 0.8}, env: {a: 0.5, d: 0.3, s: 0.8, r: 1.1}, gain: 0.42},
        choir: {name: '人声合唱', group: '管弦', kind: 'synth', gm: 52, osc: 'triangle', detune: 5, voices: 2, vibrato: {rate: 4.5, depth: 7}, filter: {freq: 2200, q: 0.5}, env: {a: 0.32, d: 0.2, s: 0.85, r: 0.7}, gain: 0.45},
        brass: {name: '铜管', group: '管弦', kind: 'synth', gm: 61, osc: 'sawtooth', filter: {freq: 1800, q: 1.4, envAmount: 2.2}, env: {a: 0.055, d: 0.18, s: 0.72, r: 0.25}, gain: 0.52},
        flute: {name: '长笛', group: '木管', kind: 'synth', gm: 73, osc: 'sine', vibrato: {rate: 5.2, depth: 6}, filter: {freq: 5000, q: 0.4}, env: {a: 0.07, d: 0.1, s: 0.85, r: 0.25}, gain: 0.5},
        lead: {name: '主音合成器', group: '合成', kind: 'synth', gm: 81, osc: 'square', filter: {freq: 2600, q: 3.5, envAmount: 1.6}, env: {a: 0.01, d: 0.15, s: 0.65, r: 0.2}, gain: 0.45},
        bass: {name: '贝斯', group: '低频', kind: 'synth', gm: 33, osc: 'sawtooth', filter: {freq: 620, q: 4.5, envAmount: 2.4}, env: {a: 0.006, d: 0.2, s: 0.55, r: 0.15}, gain: 0.7},
        sub: {name: '次低音', group: '低频', kind: 'synth', gm: 38, osc: 'sine', filter: {freq: 400, q: 0.5}, env: {a: 0.012, d: 0.4, s: 0.85, r: 0.3}, gain: 0.75},
        kit: {name: '鼓组', group: '鼓', kind: 'kit', gm: 0, style: 'basic', gain: 0.8},
        '808kit': {name: '808', group: '鼓', kind: 'kit', gm: 0, style: '808', longKick: true, gain: 0.85},
        '909kit': {name: '909', group: '鼓', kind: 'kit', gm: 0, style: '909', gain: 0.85},
        'studio': {name: '工作室鼓组', group: '鼓', kind: 'kit', gm: 0, style: 'studio', gain: 0.82},
        'live': {name: '现场鼓组', group: '鼓', kind: 'kit', gm: 0, style: 'live', gain: 0.8}
    };



    const clampFreq = value => Core.clamp(Number(value) || 1000, 20, 20000);

    const makeDriveCurve = () => {
        const size = 1024;
        const curve = new Float32Array(size);
        const norm = Math.tanh(2);
        for (let i = 0; i < size; i += 1) {
            const x = (i * 2) / (size - 1) - 1;
            curve[i] = Math.tanh(x * 2) / norm;
        }
        return curve;
    };

    const makeReverbIR = (ac, size, damp) => {
        const seconds = Core.clamp(Number(size) || 1.8, 0.2, 5);
        const frames = Math.max(64, Math.floor(ac.sampleRate * seconds));
        const buffer = ac.createBuffer(2, frames, ac.sampleRate);
        const d = Core.clamp(Number(damp) || 0, 0, 0.95);
        let seed = 7919;
        for (let channel = 0; channel < 2; channel += 1) {
            const data = buffer.getChannelData(channel);
            let last = 0;
            for (let i = 0; i < frames; i += 1) {
                seed = (seed * 1103515245 + 12345) & 0x7fffffff;
                const noise = (seed / 0x3fffffff) - 1;
                const env = Math.pow(1 - i / frames, 2.4);
                last = last * d + noise * (1 - d);
                data[i] = last * env;
            }
        }
        return buffer;
    };

    let fxClock = null;
    const buildFxModule = (ac, fx, bpm) => {
        const params = fx.params || {};
        const tempo = Number(bpm) || 120;
        const dryWet = (input, wetNode, mixGetter) => {
            const output = ac.createGain();
            const wet = ac.createGain();
            const dry = ac.createGain();
            input.connect(dry);
            dry.connect(output);
            wetNode.connect(wet);
            wet.connect(output);
            const applyMix = mix => {
                wet.gain.setTargetAtTime(mix, (fxClock == null ? ac.currentTime : fxClock), 0.03);
                dry.gain.setTargetAtTime(1 - mix * 0.35, (fxClock == null ? ac.currentTime : fxClock), 0.03);
            };
            applyMix(mixGetter(params));
            return {output, applyMix};
        };

        if (Object.prototype.hasOwnProperty.call(Model.FX_TYPES[fx.type], 'instruments')) {
            const spec = Model.FX_TYPES[fx.type];
            const nodes = [], controls = [];
            const node = n => { nodes.push(n); return n; };
            const gain = (value = 1) => { const n = node(ac.createGain()); n.gain.value = value; return n; };
            const filter = (type, freq, q = 0.707) => {
                const n = node(ac.createBiquadFilter());
                n.type = type; n.frequency.value = Math.min(freq, ac.sampleRate * 0.49); n.Q.value = q;
                return n;
            };
            const link = (...chain) => chain.slice(1).forEach((n, i) => chain[i].connect(n));
            const bind = (param, get) => controls.push([param, get]);
            const tune = (n, key) => bind(n.frequency, p => Math.min(ac.sampleRate * 0.49, p[key]));
            const input = gain(), output = gain();
            const parallel = (tail, additive = false) => {
                const wet = gain(0), dry = gain();
                link(input, dry, output); link(tail, wet, output);
                bind(wet.gain, p => p.mix); bind(dry.gain, p => additive ? 1 : 1 - p.mix);
            };
            let lfo;
            switch (fx.type) {
                case 'focusEQ': {
                    const peak = filter('peaking', 2400);
                    link(input, peak, output); tune(peak, 'freq');
                    bind(peak.Q, p => p.q); bind(peak.gain, p => p.gain); break;
                }
                case 'tiltEQ': {
                    const low = filter('lowshelf', 900), high = filter('highshelf', 900);
                    link(input, low, high, output); tune(low, 'freq'); tune(high, 'freq');
                    bind(low.gain, p => -p.tilt); bind(high.gain, p => p.tilt); break;
                }
                case 'cleanBand': {
                    const low = filter('highpass', 65), high = filter('lowpass', 15500);
                    link(input, low, high, output); tune(low, 'low'); tune(high, 'high'); break;
                }
                case 'tapeEcho': {
                    const echo = node(ac.createDelay(4)), tone = filter('lowpass', 3600, -3), feedback = gain(0);
                    link(input, echo, tone, feedback, echo); parallel(tone, true);
                    bind(echo.delayTime, (p, speed) => Math.min(3.99, p.beats * 60 / speed));
                    bind(feedback.gain, p => p.feedback); tune(tone, 'tone'); break;
                }
                case 'wander':
                case 'drift': {
                    lfo = node(ac.createOscillator()); const depth = gain(0);
                    bind(lfo.frequency, p => p.rate); bind(depth.gain, p => p.depth);
                    if (fx.type === 'wander') {
                        if (!ac.createStereoPanner) { input.connect(output); break; }
                        const pan = node(ac.createStereoPanner()); link(input, pan, output); link(lfo, depth, pan.pan);
                    } else {
                        const delay = node(ac.createDelay(0.03)); delay.delayTime.value = 0.009;
                        link(lfo, depth, delay.delayTime); input.connect(delay); parallel(delay);
                    }
                    lfo.start(); break;
                }
                case 'cabinet':
                case 'bassGlow': {
                    const guitar = fx.type === 'cabinet';
                    const cut = filter(guitar ? 'highpass' : 'lowpass', guitar ? 80 : 160);
                    const pre = gain(), shaper = node(ac.createWaveShaper());
                    shaper.curve = makeDriveCurve(); shaper.oversample = '2x';
                    const colour = filter(guitar ? 'peaking' : 'highpass', 200);
                    const top = filter('lowpass', guitar ? 4400 : 1800), post = gain(guitar ? 0.42 : 0.28);
                    link(input, cut, pre, shaper, colour, top, post); parallel(post, !guitar);
                    bind(pre.gain, p => p.drive);
                    if (guitar) { colour.gain.value = 4; tune(colour, 'body'); tune(top, 'tone'); }
                    else { tune(cut, 'freq'); tune(colour, 'freq'); }
                    break;
                }
                case 'drumCrush': {
                    const comp = node(ac.createDynamicsCompressor()), makeup = gain(2.5);
                    comp.ratio.value = 8; comp.knee.value = 5;
                    link(input, comp, makeup); parallel(makeup);
                    for (const key of ['threshold','attack','release']) bind(comp[key], p => p[key]);
                    break;
                }
                case 'pianoBody': {
                    const body = filter('peaking', 260, 1.3), hammer = filter('peaking', 3200, 0.9);
                    link(input, body, hammer, output); tune(body, 'freq');
                    bind(body.gain, p => p.body); bind(hammer.gain, p => p.hammer); break;
                }
            }
            let initial = true;
            const apply = (raw, speed) => {
                const p = {};
                for (const {key, min, max} of spec.knobs) {
                    p[key] = Number.isFinite(raw?.[key]) ? Core.clamp(raw[key], min, max) : spec.params[key];
                }
                for (const [param, get] of controls) {
                    const value = get(p, Core.clamp(Number(speed) || tempo, 20, 400));
                    if (initial) param.value = value;
                    else param.setTargetAtTime(value, fxClock ?? ac.currentTime, 0.015);
                }
                initial = false;
            };
            apply(params, tempo);
            return {input, output, apply, dispose() {
                if (lfo) { try { lfo.stop(); } catch {} }
                nodes.forEach(n => n.disconnect());
            }};
        }

        switch (fx.type) {
            case 'filter': {
                const count = Core.clamp(Math.round((params.slope || 12) / 12) || 1, 1, 4);
                const filters = [];
                for (let i = 0; i < count; i += 1) {
                    const node = ac.createBiquadFilter();
                    if (i > 0) filters[i - 1].connect(node);
                    filters.push(node);
                }
                const apply = p => {
                    const mode = p.mode === 'bandpass' ? 'bandpass' : p.mode === 'highpass' ? 'highpass' : 'lowpass';
                    filters.forEach(node => {
                        node.type = mode;
                        node.frequency.setTargetAtTime(clampFreq(p.freq), (fxClock == null ? ac.currentTime : fxClock), 0.02);
                        node.Q.setTargetAtTime(Core.clamp(Number(p.q) || 0.7, 0.0001, 30), (fxClock == null ? ac.currentTime : fxClock), 0.02);
                    });
                };
                apply(params);
                return {
                    input: filters[0], output: filters[filters.length - 1], apply,
                    dispose() { filters.forEach(node => { try { node.disconnect(); } catch (e) { } }); }
                };
            }

            case 'comb': {
                const input = ac.createGain();
                const delay = ac.createDelay(0.1);
                const feedback = ac.createGain();
                input.connect(delay);
                delay.connect(feedback);
                feedback.connect(delay);
                const {output, applyMix} = dryWet(input, delay, p => Core.clamp(Number(p.mix) || 0, 0, 1));
                const apply = p => {
                    delay.delayTime.setTargetAtTime(Core.clamp(Number(p.time) || 0.008, 0.001, 0.05), (fxClock == null ? ac.currentTime : fxClock), 0.02);
                    feedback.gain.setTargetAtTime(Core.clamp(Number(p.feedback) || 0, 0, 0.9), (fxClock == null ? ac.currentTime : fxClock), 0.02);
                    applyMix(Core.clamp(Number(p.mix) || 0, 0, 1));
                };
                apply(params);
                return {
                    input, output, apply,
                    dispose() { [input, delay, feedback, output].forEach(n => { try { n.disconnect(); } catch (e) { } }); }
                };
            }

            case 'eq8': {
                const freqs = [60, 150, 400, 1000, 2500, 6000, 12000, 16000];
                const keys = ['b60', 'b150', 'b400', 'b1k', 'b25k', 'b6k', 'b12k', 'b16k'];
                const filters = freqs.map(freq => {
                    const node = ac.createBiquadFilter();
                    node.type = 'peaking';
                    node.frequency.value = freq;
                    node.Q.value = 1.2;
                    return node;
                });
                filters.forEach((node, i) => { if (i > 0) filters[i - 1].connect(node); });
                const apply = p => {
                    filters.forEach((node, i) => {
                        node.gain.setTargetAtTime(Core.clamp(Number(p[keys[i]]) || 0, -12, 12), (fxClock == null ? ac.currentTime : fxClock), 0.03);
                    });
                };
                apply(params);
                return {
                    input: filters[0], output: filters[filters.length - 1], apply,
                    dispose() { filters.forEach(n => { try { n.disconnect(); } catch (e) { } }); }
                };
            }

            case 'comp': {
                const comp = ac.createDynamicsCompressor();
                const makeup = ac.createGain();
                comp.connect(makeup);
                const apply = p => {
                    comp.threshold.setTargetAtTime(Core.clamp(Number(p.threshold) || -18, -60, 0), (fxClock == null ? ac.currentTime : fxClock), 0.02);
                    comp.ratio.setTargetAtTime(Core.clamp(Number(p.ratio) || 4, 1, 20), (fxClock == null ? ac.currentTime : fxClock), 0.02);
                    comp.attack.setTargetAtTime(Core.clamp(Number(p.attack) || 0.01, 0.001, 0.5), (fxClock == null ? ac.currentTime : fxClock), 0.02);
                    comp.release.setTargetAtTime(Core.clamp(Number(p.release) || 0.2, 0.02, 1), (fxClock == null ? ac.currentTime : fxClock), 0.02);
                    comp.knee.setTargetAtTime(6, (fxClock == null ? ac.currentTime : fxClock), 0.02);
                    makeup.gain.setTargetAtTime(Math.pow(10, (Number(p.gain) || 0) / 20), (fxClock == null ? ac.currentTime : fxClock), 0.02);
                };
                apply(params);
                return {
                    input: comp, output: makeup, apply,
                    dispose() { try { comp.disconnect(); makeup.disconnect(); } catch (e) { } }
                };
            }

            case 'limiter': {
                const comp = ac.createDynamicsCompressor();
                comp.ratio.value = 20;
                comp.knee.value = 0;
                comp.attack.value = 0.002;
                const makeup = ac.createGain();
                comp.connect(makeup);
                const apply = p => {
                    comp.threshold.setTargetAtTime(Core.clamp(Number(p.threshold) || -2, -60, 0), (fxClock == null ? ac.currentTime : fxClock), 0.02);
                    comp.release.setTargetAtTime(Core.clamp(Number(p.release) || 0.12, 0.01, 1), (fxClock == null ? ac.currentTime : fxClock), 0.02);
                    makeup.gain.setTargetAtTime(Math.pow(10, (Number(p.gain) || 0) / 20), (fxClock == null ? ac.currentTime : fxClock), 0.02);
                };
                apply(params);
                return {
                    input: comp, output: makeup, apply,
                    dispose() { try { comp.disconnect(); makeup.disconnect(); } catch (e) { } }
                };
            }

            case 'multiband': {
                const input = ac.createGain();
                const output = ac.createGain();
                const bands = [
                    {key: 'low', filters: [['lowpass', 220]]},
                    {key: 'mid', filters: [['lowpass', 2200], ['highpass', 220]]},
                    {key: 'high', filters: [['highpass', 2200]]}
                ];
                const built = bands.map(band => {
                    let tail = input;
                    band.filters.forEach(pair => {
                        const filter = ac.createBiquadFilter();
                        filter.type = pair[0];
                        filter.frequency.value = pair[1];
                        filter.Q.value = 0.7;
                        tail.connect(filter);
                        tail = filter;
                    });
                    const comp = ac.createDynamicsCompressor();
                    comp.ratio.value = 3;
                    comp.knee.value = 6;
                    comp.attack.value = 0.006;
                    comp.release.value = 0.18;
                    const gain = ac.createGain();
                    tail.connect(comp);
                    comp.connect(gain);
                    gain.connect(output);
                    return {comp, gain};
                });
                const apply = p => {
                    built.forEach((band, i) => {
                        const key = bands[i].key;
                        band.comp.threshold.setTargetAtTime(Core.clamp(Number(p[key]) || -18, -60, 0), (fxClock == null ? ac.currentTime : fxClock), 0.03);
                        band.comp.ratio.setTargetAtTime(Core.clamp(Number(p.ratio) || 3, 1, 20), (fxClock == null ? ac.currentTime : fxClock), 0.03);
                    });
                };
                apply(params);
                return {
                    input, output, apply,
                    dispose() { built.forEach(b => { try { b.comp.disconnect(); b.gain.disconnect(); } catch (e) { } }); }
                };
            }

            case 'drive': {
                const input = ac.createGain();
                const pre = ac.createGain();
                const shaper = ac.createWaveShaper();
                shaper.curve = makeDriveCurve();
                shaper.oversample = '2x';
                const tone = ac.createBiquadFilter();
                tone.type = 'lowpass';
                const post = ac.createGain();
                post.gain.value = 0.6;
                input.connect(pre);
                pre.connect(shaper);
                shaper.connect(tone);
                tone.connect(post);
                const {output, applyMix} = dryWet(input, post, p => Core.clamp(Number(p.mix) == null ? 0.7 : Number(p.mix), 0, 1));
                const apply = p => {
                    pre.gain.setTargetAtTime(Core.clamp(Number(p.drive) || 1, 1, 40), (fxClock == null ? ac.currentTime : fxClock), 0.03);
                    tone.frequency.setTargetAtTime(clampFreq(p.tone), (fxClock == null ? ac.currentTime : fxClock), 0.03);
                    applyMix(Core.clamp(Number(p.mix) == null ? 0.7 : Number(p.mix), 0, 1));
                };
                apply(params);
                return {
                    input, output, apply,
                    dispose() { [input, pre, shaper, tone, post, output].forEach(n => { try { n.disconnect(); } catch (e) { } }); }
                };
            }

            case 'chorus':
            case 'flanger': {
                const isFlanger = fx.type === 'flanger';
                const input = ac.createGain();
                const delay = ac.createDelay(0.1);
                const feedback = ac.createGain();
                const lfo = ac.createOscillator();
                const lfoGain = ac.createGain();
                lfo.type = 'sine';
                input.connect(delay);
                delay.connect(feedback);
                feedback.connect(delay);
                lfo.connect(lfoGain);
                lfoGain.connect(delay.delayTime);
                lfo.start();
                const {output, applyMix} = dryWet(input, delay, p => Core.clamp(Number(p.mix) == null ? 0.35 : Number(p.mix), 0, 1));
                const apply = (p, tempoNow) => {
                    const rate = Core.clamp(Number(p.rate) || 0.4, 0.02, 8);
                    const depth = Core.clamp(Number(p.depth) || 0.002, 0.0002, 0.02);
                    lfo.frequency.setTargetAtTime(rate, (fxClock == null ? ac.currentTime : fxClock), 0.05);
                    lfoGain.gain.setTargetAtTime(depth, (fxClock == null ? ac.currentTime : fxClock), 0.05);
                    delay.delayTime.setTargetAtTime(isFlanger ? 0.005 : 0.02, (fxClock == null ? ac.currentTime : fxClock), 0.05);
                    feedback.gain.setTargetAtTime(isFlanger ? Core.clamp(Number(p.feedback) || 0, 0, 0.9) : 0.12, (fxClock == null ? ac.currentTime : fxClock), 0.05);
                    applyMix(Core.clamp(Number(p.mix) == null ? 0.35 : Number(p.mix), 0, 1));
                    void tempoNow;
                };
                apply(params, tempo);
                return {
                    input, output, apply,
                    dispose() {
                        try { lfo.stop(); } catch (e) { }
                        [input, delay, feedback, lfo, lfoGain, output].forEach(n => { try { n.disconnect(); } catch (e) { } });
                    }
                };
            }

            case 'phaser': {
                const input = ac.createGain();
                const output = ac.createGain();
                const dry = ac.createGain();
                const wet = ac.createGain();
                const filters = [0, 1, 2, 3].map(() => {
                    const node = ac.createBiquadFilter();
                    node.type = 'allpass';
                    node.frequency.value = 600;
                    node.Q.value = 0.7;
                    return node;
                });
                filters.forEach((node, i) => { if (i > 0) filters[i - 1].connect(node); });
                const feedback = ac.createGain();
                filters[filters.length - 1].connect(feedback);
                feedback.connect(filters[0]);
                input.connect(filters[0]);
                input.connect(dry);
                dry.connect(output);
                filters[filters.length - 1].connect(wet);
                wet.connect(output);
                const lfo = ac.createOscillator();
                const lfoGain = ac.createGain();
                lfo.type = 'sine';
                lfo.connect(lfoGain);
                filters.forEach(node => lfoGain.connect(node.frequency));
                lfo.start();
                const apply = p => {
                    const rate = Core.clamp(Number(p.rate) || 0.4, 0.02, 6);
                    const depth = Core.clamp(Number(p.depth) == null ? 0.7 : Number(p.depth), 0, 1);
                    const mix = Core.clamp(Number(p.mix) == null ? 0.5 : Number(p.mix), 0, 1);
                    lfo.frequency.setTargetAtTime(rate, (fxClock == null ? ac.currentTime : fxClock), 0.05);
                    lfoGain.gain.setTargetAtTime(300 + depth * 900, (fxClock == null ? ac.currentTime : fxClock), 0.05);
                    filters.forEach(node => node.frequency.setTargetAtTime(700, (fxClock == null ? ac.currentTime : fxClock), 0.05));
                    feedback.gain.setTargetAtTime(Core.clamp(Number(p.feedback) || 0, 0, 0.85), (fxClock == null ? ac.currentTime : fxClock), 0.05);
                    wet.gain.setTargetAtTime(mix, (fxClock == null ? ac.currentTime : fxClock), 0.05);
                    dry.gain.setTargetAtTime(1 - mix * 0.4, (fxClock == null ? ac.currentTime : fxClock), 0.05);
                };
                apply(params);
                return {
                    input, output, apply,
                    dispose() {
                        try { lfo.stop(); } catch (e) { }
                        [input, output, dry, wet, feedback, lfo, lfoGain].forEach(n => { try { n.disconnect(); } catch (e) { } });
                        filters.forEach(n => { try { n.disconnect(); } catch (e) { } });
                    }
                };
            }

            case 'tremolo': {
                const input = ac.createGain();
                const output = ac.createGain();
                const vca = ac.createGain();
                const lfo = ac.createOscillator();
                const lfoGain = ac.createGain();
                lfo.type = 'sine';
                input.connect(vca);
                vca.connect(output);
                lfo.connect(lfoGain);
                lfoGain.connect(vca.gain);
                lfo.start();
                const apply = p => {
                    const rate = Core.clamp(Number(p.rate) || 5, 0.1, 20);
                    const depth = Core.clamp(Number(p.depth) == null ? 0.6 : Number(p.depth), 0, 1);
                    lfo.frequency.setTargetAtTime(rate, (fxClock == null ? ac.currentTime : fxClock), 0.05);
                    lfoGain.gain.setTargetAtTime(depth * 0.5, (fxClock == null ? ac.currentTime : fxClock), 0.05);
                    vca.gain.setTargetAtTime(1 - depth * 0.5, (fxClock == null ? ac.currentTime : fxClock), 0.05);
                };
                apply(params);
                return {
                    input, output, apply,
                    dispose() {
                        try { lfo.stop(); } catch (e) { }
                        [input, output, vca, lfo, lfoGain].forEach(n => { try { n.disconnect(); } catch (e) { } });
                    }
                };
            }

            case 'gate':
            case 'pump': {
                const input = ac.createGain();
                const output = ac.createGain();
                const vca = ac.createGain();
                const lfo = ac.createOscillator();
                const lfoGain = ac.createGain();
                lfo.type = fx.type === 'gate' ? 'square' : 'sine';
                input.connect(vca);
                vca.connect(output);
                lfo.connect(lfoGain);
                lfoGain.connect(vca.gain);
                lfo.start();
                const apply = (p, tempoNow) => {
                    const tempoUsed = Number(tempoNow) || 120;
                    const div = Core.clamp(Number(p.div) || 0.25, 0.0625, 4);
                    const depth = Core.clamp(Number(p.depth) == null ? 0.6 : Number(p.depth), 0, 1);
                    lfo.frequency.setTargetAtTime((tempoUsed / 60) / div, (fxClock == null ? ac.currentTime : fxClock), 0.05);
                    lfoGain.gain.setTargetAtTime(depth * 0.5, (fxClock == null ? ac.currentTime : fxClock), 0.05);
                    vca.gain.setTargetAtTime(1 - depth * 0.5, (fxClock == null ? ac.currentTime : fxClock), 0.05);
                };
                apply(params, tempo);
                return {
                    input, output, apply,
                    dispose() {
                        try { lfo.stop(); } catch (e) { }
                        [input, output, vca, lfo, lfoGain].forEach(n => { try { n.disconnect(); } catch (e) { } });
                    }
                };
            }

            case 'pingpong': {
                const input = ac.createGain();
                const output = ac.createGain();
                const splitter = ac.createChannelSplitter(2);
                const merger = ac.createChannelMerger(2);
                const delayL = ac.createDelay(2);
                const delayR = ac.createDelay(2);
                const fbL = ac.createGain();
                const fbR = ac.createGain();
                const wet = ac.createGain();
                const dry = ac.createGain();
                input.connect(splitter);
                splitter.connect(delayL, 0);
                splitter.connect(delayR, 1);
                delayL.connect(fbL);
                fbL.connect(delayR);
                delayR.connect(fbR);
                fbR.connect(delayL);
                delayL.connect(merger, 0, 0);
                delayR.connect(merger, 0, 1);
                merger.connect(wet);
                wet.connect(output);
                input.connect(dry);
                dry.connect(output);
                const apply = p => {
                    const time = Core.clamp(Number(p.time) || 0.25, 0.02, 1.5);
                    const fb = Core.clamp(Number(p.feedback) || 0, 0, 0.85);
                    const mix = Core.clamp(Number(p.mix) == null ? 0.3 : Number(p.mix), 0, 1);
                    delayL.delayTime.setTargetAtTime(time, (fxClock == null ? ac.currentTime : fxClock), 0.05);
                    delayR.delayTime.setTargetAtTime(time, (fxClock == null ? ac.currentTime : fxClock), 0.05);
                    fbL.gain.setTargetAtTime(fb, (fxClock == null ? ac.currentTime : fxClock), 0.05);
                    fbR.gain.setTargetAtTime(fb, (fxClock == null ? ac.currentTime : fxClock), 0.05);
                    wet.gain.setTargetAtTime(mix, (fxClock == null ? ac.currentTime : fxClock), 0.05);
                    dry.gain.setTargetAtTime(1 - mix * 0.35, (fxClock == null ? ac.currentTime : fxClock), 0.05);
                };
                apply(params);
                return {
                    input, output, apply,
                    dispose() {
                        [input, output, splitter, merger, delayL, delayR, fbL, fbR, wet, dry].forEach(n => {
                            try { n.disconnect(); } catch (e) { }
                        });
                    }
                };
            }

            case 'width': {
                const input = ac.createGain();
                const splitter = ac.createChannelSplitter(2);
                const merger = ac.createChannelMerger(2);
                const mid = ac.createGain();
                const side = ac.createGain();
                const lToMid = ac.createGain();
                const rToMid = ac.createGain();
                const lToSide = ac.createGain();
                const rToSide = ac.createGain();
                const sideL = ac.createGain();
                const sideR = ac.createGain();
                lToMid.gain.value = 0.5;
                rToMid.gain.value = 0.5;
                lToSide.gain.value = 0.5;
                rToSide.gain.value = -0.5;
                input.connect(splitter);
                splitter.connect(lToMid, 0);
                splitter.connect(rToMid, 1);
                splitter.connect(lToSide, 0);
                splitter.connect(rToSide, 1);
                lToMid.connect(mid);
                rToMid.connect(mid);
                lToSide.connect(side);
                rToSide.connect(side);
                mid.connect(merger, 0, 0);
                mid.connect(merger, 0, 1);
                side.connect(sideL);
                side.connect(sideR);
                sideL.connect(merger, 0, 0);
                sideR.connect(merger, 0, 1);
                const apply = p => {
                    const width = Core.clamp(Number(p.width) == null ? 1.2 : Number(p.width), 0, 2.5);
                    sideL.gain.setTargetAtTime(0.5 * width, (fxClock == null ? ac.currentTime : fxClock), 0.03);
                    sideR.gain.setTargetAtTime(-0.5 * width, (fxClock == null ? ac.currentTime : fxClock), 0.03);
                };
                apply(params);
                return {
                    input, output: merger, apply,
                    dispose() {
                        [input, splitter, merger, mid, side, lToMid, rToMid, lToSide, rToSide, sideL, sideR].forEach(n => {
                            try { n.disconnect(); } catch (e) { }
                        });
                    }
                };
            }

            case 'reverb': {
                const input = ac.createGain();
                const convolver = ac.createConvolver();
                const wet = ac.createGain();
                const dry = ac.createGain();
                const output = ac.createGain();
                let lastSize = 0;
                let lastDamp = -1;
                input.connect(dry);
                dry.connect(output);
                input.connect(convolver);
                convolver.connect(wet);
                wet.connect(output);
                const apply = p => {
                    const size = Core.clamp(Number(p.size) || 1.8, 0.25, 4.5);
                    const damp = Core.clamp(Number(p.damp) || 0, 0, 1);
                    const mix = Core.clamp(Number(p.mix) == null ? 0.3 : Number(p.mix), 0, 1);
                    if (Math.abs(size - lastSize) > 0.15 || Math.abs(damp - lastDamp) > 0.08) {
                        lastSize = size;
                        lastDamp = damp;
                        try { convolver.buffer = makeReverbIR(ac, size, damp); } catch (e) { }
                    }
                    wet.gain.setTargetAtTime(mix, (fxClock == null ? ac.currentTime : fxClock), 0.03);
                    dry.gain.setTargetAtTime(1 - mix * 0.45, (fxClock == null ? ac.currentTime : fxClock), 0.03);
                };
                apply(params);
                return {
                    input, output, apply,
                    dispose() { [input, convolver, wet, dry, output].forEach(n => { try { n.disconnect(); } catch (e) { } }); }
                };
            }

            case 'delay':
            default: {
                const input = ac.createGain();
                const dry = ac.createGain();
                const wet = ac.createGain();
                const delay = ac.createDelay(2);
                const feedback = ac.createGain();
                const output = ac.createGain();
                input.connect(dry);
                dry.connect(output);
                input.connect(delay);
                delay.connect(feedback);
                feedback.connect(delay);
                delay.connect(wet);
                wet.connect(output);
                const apply = p => {
                    const mix = Core.clamp(Number(p.mix) == null ? 0.22 : Number(p.mix), 0, 1);
                    delay.delayTime.setTargetAtTime(Core.clamp(Number(p.time) || 0.3, 0.01, 2), (fxClock == null ? ac.currentTime : fxClock), 0.05);
                    feedback.gain.setTargetAtTime(Core.clamp(Number(p.feedback) || 0.3, 0, 0.9), (fxClock == null ? ac.currentTime : fxClock), 0.05);
                    wet.gain.setTargetAtTime(mix, (fxClock == null ? ac.currentTime : fxClock), 0.05);
                    dry.gain.setTargetAtTime(1 - mix * 0.5, (fxClock == null ? ac.currentTime : fxClock), 0.05);
                };
                apply(params);
                return {
                    input, output, apply,
                    dispose() {
                        [input, dry, wet, delay, feedback, output].forEach(n => { try { n.disconnect(); } catch (e) { } });
                    }
                };
            }
        }
    };

    const enabledFx = (list, track) => (list || []).filter(fx => fx && fx.on !== false && Model.acceptsFx(fx.type, track));
    const fxSignature = list => JSON.stringify(list.map(fx => [fx.id, fx.type, fx.type === 'filter' ? fx.params?.slope : null]));

    const buildTrackChain = (ac, track, master, sendTarget, bpm, bypassFx) => {
        const gain = ac.createGain();
        const panner = ac.createStereoPanner ? ac.createStereoPanner() : ac.createPanner();
        if (!ac.createStereoPanner) panner.panningModel = 'equalpower';
        const low = ac.createBiquadFilter();
        low.type = 'lowshelf';
        low.frequency.value = 320;
        const mid = ac.createBiquadFilter();
        mid.type = 'peaking';
        mid.frequency.value = 1200;
        mid.Q.value = 1;
        const high = ac.createBiquadFilter();
        high.type = 'highshelf';
        high.frequency.value = 3500;
        gain.connect(panner);
        panner.connect(low);
        low.connect(mid);
        mid.connect(high);

        let tail = high;
        const modules = [];
        if (!bypassFx) enabledFx(track.fx, track).forEach(fx => {
            const module = buildFxModule(ac, fx, bpm);
            tail.connect(module.input);
            tail = module.output;
            modules.push({fx, apply: module.apply, dispose: module.dispose});
        });

        const send = ac.createGain();
        const analyser = ac.createAnalyser();
        analyser.fftSize = 256;
        tail.connect(analyser);
        analyser.connect(send);
        send.connect(sendTarget);
        const route = ac.createGain();
        analyser.connect(route);
        return {gain, panner, low, mid, high, send, analyser, route, modules};
    };

    const instOf = id => INSTRUMENTS[id] || INSTRUMENTS.piano;

    const instFor = track => {
        const base = instOf(track.inst);
        const tone = track && track.tone;
        if (!tone || base.kind === 'kit') return base;
        const inst = Object.assign({}, base);
        const env = Object.assign({}, base.env || {});
        if (tone.attack != null) env.a = tone.attack;
        if (tone.decay != null) env.d = tone.decay;
        if (tone.sustain != null) env.s = tone.sustain;
        if (tone.release != null) env.r = tone.release;
        inst.env = env;
        if (base.filter || tone.cutoff != null || tone.resonance != null) {
            inst.filter = Object.assign({freq: 3000, q: 0.7}, base.filter || {});
            if (tone.cutoff != null) inst.filter.freq = tone.cutoff;
            if (tone.resonance != null) inst.filter.q = tone.resonance;
        }
        return inst;
    };

    const isDrumInst = id => instOf(id).kind === 'kit';

    const makeNoise = (ac, seconds) => {
        const frames = Math.floor(ac.sampleRate * (seconds || 2));
        const buffer = ac.createBuffer(1, frames, ac.sampleRate);
        const data = buffer.getChannelData(0);
        let seed = 1234567;
        for (let i = 0; i < frames; i += 1) {
            seed = (seed * 1103515245 + 12345) & 0x7fffffff;
            data[i] = (seed / 0x3fffffff) - 1;
        }
        return buffer;
    };

    const makeImpulse = ac => {
        const seconds = 2.2;
        const frames = Math.floor(ac.sampleRate * seconds);
        const buffer = ac.createBuffer(2, frames, ac.sampleRate);
        let seed = 99991;
        for (let channel = 0; channel < 2; channel += 1) {
            const data = buffer.getChannelData(channel);
            for (let i = 0; i < frames; i += 1) {
                seed = (seed * 1103515245 + 12345) & 0x7fffffff;
                const noise = (seed / 0x3fffffff) - 1;
                const decay = Math.pow(1 - i / frames, 2.6);
                data[i] = noise * decay * (channel ? 0.85 : 1);
            }
        }
        return buffer;
    };

    const applyEnv = (param, when, dur, env, peak) => {
        const a = Math.max(0.0015, env.a || 0.005);
        const d = Math.max(0.01, env.d || 0.2);
        const s = Core.clamp(env.s == null ? 0.6 : env.s, 0, 1);
        const r = Math.max(0.02, env.r || 0.3);
        const off = when + Math.max(dur, 0.02);
        const sustainLevel = Math.max(0.0001, peak * s);
        param.setValueAtTime(0, when);
        if (a >= dur * 0.8) {
            param.linearRampToValueAtTime(peak * 0.8, when + Math.max(0.008, dur * 0.5));
            param.linearRampToValueAtTime(0.0001, off + r);
            return off + r;
        }
        param.linearRampToValueAtTime(peak, when + a);
        const decayEnd = Math.min(off, when + a + d);
        if (decayEnd > when + a) param.linearRampToValueAtTime(sustainLevel, decayEnd);
        if (off > decayEnd) param.setValueAtTime(sustainLevel, off);
        param.linearRampToValueAtTime(0.0001, off + r);
        return off + r;
    };

    const scheduleSynth = (ac, dest, inst, freq, when, dur, vel, noise) => {
        const voiceGain = ac.createGain();
        const peak = vel * (inst.gain == null ? 0.5 : inst.gain);
        const endTime = applyEnv(voiceGain.gain, when, dur, inst.env, peak);

        let tail = voiceGain;
        if (inst.filter) {
            const filter = ac.createBiquadFilter();
            filter.type = 'lowpass';
            const base = Core.clamp(inst.filter.freq || 3000, 60, 18000);
            filter.Q.value = inst.filter.q || 0.7;
            if (inst.filter.envAmount) {
                const open = Core.clamp(base * (1 + inst.filter.envAmount), 80, 18000);
                filter.frequency.setValueAtTime(open, when);
                filter.frequency.exponentialRampToValueAtTime(base, when + Math.min(0.4, Math.max(0.08, dur * 0.6)));
            } else {
                filter.frequency.setValueAtTime(base, when);
            }
            voiceGain.connect(filter);
            tail = filter;
        }
        tail.connect(dest);

        const oscillators = [];
        if (inst.kind === 'fm') {
            const carrier = ac.createOscillator();
            const modulator = ac.createOscillator();
            const modGain = ac.createGain();
            carrier.type = 'sine';
            modulator.type = 'sine';
            carrier.frequency.setValueAtTime(freq, when);
            modulator.frequency.setValueAtTime(freq * (inst.ratio || 2), when);
            modGain.gain.setValueAtTime(freq * (inst.index || 1.5), when);
            modGain.gain.exponentialRampToValueAtTime(Math.max(0.5, freq * 0.05), when + Math.min(1.2, dur));
            modulator.connect(modGain);
            modGain.connect(carrier.frequency);
            carrier.connect(voiceGain);
            oscillators.push(carrier, modulator);
        } else {
            const count = inst.voices || 1;
            const detune = inst.detune || 0;
            const partials = inst.partials || [1];
            partials.forEach((partial, pIndex) => {
                for (let v = 0; v < count; v += 1) {
                    const osc = ac.createOscillator();
                    osc.type = inst.osc || 'triangle';
                    osc.frequency.setValueAtTime(freq * partial, when);
                    if (count > 1) osc.detune.setValueAtTime((v === 0 ? -detune : detune), when);
                    const mix = ac.createGain();
                    mix.gain.value = 1 / (count * (pIndex + 1));
                    osc.connect(mix);
                    mix.connect(voiceGain);
                    if (inst.vibrato) {
                        const lfo = ac.createOscillator();
                        const lfoGain = ac.createGain();
                        lfo.frequency.value = inst.vibrato.rate || 5;
                        lfoGain.gain.value = inst.vibrato.depth || 5;
                        lfo.connect(lfoGain);
                        lfoGain.connect(osc.detune);
                        oscillators.push(lfo);
                    }
                    oscillators.push(osc);
                }
            });
        }

        oscillators.forEach(osc => {
            osc.start(when);
            osc.stop(endTime + 0.05);
        });
        void noise;
        return {endTime, stop: time => oscillators.forEach(osc => { try { osc.stop(time); } catch (e) { } })};
    };

    const scheduleDrum = (ac, dest, inst, pitch, when, vel, noise) => {
        const out = ac.createGain();
        out.gain.value = vel * (inst.gain == null ? 0.8 : inst.gain);
        out.connect(dest);

        const noiseSource = (filterType, freq, decay, gain, offset) => {
            const source = ac.createBufferSource();
            source.buffer = noise;
            const filter = ac.createBiquadFilter();
            filter.type = filterType;
            filter.frequency.value = freq;
            const env = ac.createGain();
            const start = when + (offset || 0);
            env.gain.setValueAtTime(gain, start);
            env.gain.exponentialRampToValueAtTime(0.0001, start + decay);
            source.connect(filter);
            filter.connect(env);
            env.connect(out);
            source.start(start);
            source.stop(start + decay + 0.02);
            return source;
        };

        const tone = (from, to, decay, gain, type) => {
            const osc = ac.createOscillator();
            const env = ac.createGain();
            osc.type = type || 'sine';
            osc.frequency.setValueAtTime(from, when);
            osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), when + decay * 0.8);
            env.gain.setValueAtTime(gain, when);
            env.gain.exponentialRampToValueAtTime(0.0001, when + decay);
            osc.connect(env);
            env.connect(out);
            osc.start(when);
            osc.stop(when + decay + 0.02);
            return osc;
        };

        const longKick = !!inst.longKick;
        const style = inst.style || 'basic';
        const kick = style === '808' ? {from: 92, to: 28, decay: 1.45, click: 0.5}
            : style === '909' ? {from: 210, to: 52, decay: 0.2, click: 1.3}
            : style === 'studio' ? {from: 165, to: 48, decay: 0.3, click: 1.0}
            : style === 'live' ? {from: 135, to: 42, decay: 0.42, click: 0.8}
            : {from: 150, to: 45, decay: 0.34, click: 1};
        const snareDecay = style === '909' ? 0.12 : style === '808' ? 0.26 : style === 'studio' ? 0.17 : 0.22;
        const snareFreq = style === '909' ? 2400 : style === '808' ? 1200 : style === 'studio' ? 1800 : 1500;
        const hatDecay = style === '909' ? 0.09 : style === '808' ? 0.03 : style === 'studio' ? 0.05 : 0.07;
        const hatFreq = style === '909' ? 9800 : style === '808' ? 7600 : style === 'studio' ? 8800 : 8200;
        switch (pitch) {
            case 36:
                tone(kick.from, kick.to, kick.decay, 0.95);
                if (kick.click > 1) noiseSource('highpass', 3500, 0.02, 0.25 * (kick.click - 1), 0);
                break;
            case 38:
                noiseSource('highpass', snareFreq, snareDecay, 0.55, 0);
                tone(style === '909' ? 240 : 200, 150, style === '808' ? 0.14 : 0.09, 0.4, 'triangle');
                break;
            case 39:
                noiseSource('bandpass', 1400, 0.12, 0.4, 0);
                noiseSource('bandpass', 1400, 0.12, 0.3, 0.014);
                noiseSource('bandpass', 1400, 0.14, 0.25, 0.028);
                break;
            case 42:
                noiseSource('highpass', hatFreq, hatDecay, 0.32, 0);
                break;
            case 44:
                noiseSource('highpass', 7800, 0.03, 0.22, 0);
                break;
            case 46:
                noiseSource('highpass', 7000, style === '909' ? 0.5 : style === '808' ? 0.24 : 0.32, 0.28, 0);
                break;
            case 41:
                tone(120, 70, 0.32, 0.6);
                break;
            case 45:
                tone(160, 95, 0.28, 0.55);
                break;
            case 48:
                tone(220, 130, 0.24, 0.5);
                break;
            case 49:
                noiseSource('highpass', 5200, 1.4, 0.3, 0);
                break;
            default:
                noiseSource('highpass', 3000, 0.08, 0.3, 0);
        }
        void noise;
        return {
            endTime: when + 2,
            stop: time => { try { out.disconnect(); } catch (e) { } void time; }
        };
    };

    class MusicEngine {
        constructor() {
            this.ac = null;
            this.projectSamples = new Map();
            this.master = null;
            this.reverb = null;
            this.reverbSend = null;
            this.noise = null;
            this.buses = new Map();
            this.playing = false;
            this.anchorTime = 0;
            this.anchorBeat = 0;
            this.beatDur = 0.5;
            this.loop = {on: false, start: 0, end: 0};
            this.scheduledBeat = 0;
            this.totalBeats = 0;
            this.timer = null;
            this.onTick = null;
            this.project = null;
            this.activeSources = [];
            this.buffers = new Map();
            this.masterVolume = 0.85;
        }

        ensure() {
            if (this.ac) return this.ac;
            const Ctor = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
            if (!Ctor) throw new Error('这个浏览器没有 Web Audio');
            this.ac = new Ctor({latencyHint: 'interactive'});
            this.noise = makeNoise(this.ac, 2);
            this.buildMaster(this.ac);
            return this.ac;
        }

        buildMaster(ac) {
            this.master = ac.createGain();
            this.master.gain.value = this.masterVolume;
            const comp = ac.createDynamicsCompressor();
            comp.threshold.value = -12;
            comp.knee.value = 8;
            comp.ratio.value = 3;
            comp.attack.value = 0.004;
            comp.release.value = 0.22;
            const analyser = ac.createAnalyser();
            analyser.fftSize = 256;
            this.masterPanner = ac.createStereoPanner ? ac.createStereoPanner() : ac.createPanner();
            this.master.connect(this.masterPanner);
            this.masterComp = comp;
            this.masterAnalyser = analyser;
            this.masterPanner.connect(comp);
            comp.connect(analyser);
            analyser.connect(ac.destination);
            this.analyser = analyser;
            this.masterFx = [];
            this.masterSig = '';

            this.reverb = ac.createConvolver();
            this.reverb.buffer = makeImpulse(ac);
            this.reverbSend = ac.createGain();
            this.reverbSend.gain.value = 0.9;
            this.reverbSend.connect(this.reverb);
            this.reverb.connect(this.master);
        }

        resume() {
            if (this.ac && this.ac.state === 'suspended') this.ac.resume();
        }

        async ensureSample(id) {
            if (!id) return null;
            if (this.buffers.has(id)) return this.buffers.get(id);
            const record = this.projectSamples.get(id) || await Samples.get(id);
            if (!record || !record.bytes) return null;
            const ac = this.ensure();
            try {
                const copy = record.bytes.slice ? record.bytes.slice(0) : record.bytes;
                const buffer = await Promise.race([
                    ac.decodeAudioData(copy),
                    new Promise((resolve, reject) => setTimeout(() => reject(new Error('decode-timeout')), 20000))
                ]);
                if (!buffer || !buffer.length || (buffer.duration != null && !(buffer.duration > 0))) throw new Error('empty-audio');
                this.buffers.set(id, buffer);
                return buffer;
            } catch (error) {
                console.warn('[Gandi3 音乐编辑器 Plus] 采样解码失败', id, error);
                return null;
            }
        }

        replaceProjectSamples(samples) {
            this.projectSamples = samples ? new Map(samples) : new Map();
            this.projectSamples.forEach((record, id) => this.buffers.delete(id));
        }

        async sampleRecord(id) {
            if (!id) return null;
            if (this.projectSamples.has(id)) return this.projectSamples.get(id);
            const record = await Samples.get(id);
            if (!record || !record.bytes) return null;
            const item = {bytes: record.bytes, name: record.name || 'audio'};
            this.projectSamples.set(id, item);
            return item;
        }

        async loadSamples(project) {
            const ids = [];
            project.tracks.forEach(track => {
                (track.audio || []).forEach(clip => {
                    if (clip.sampleId && ids.indexOf(clip.sampleId) < 0) ids.push(clip.sampleId);
                });
                Object.keys(track.drumSamples || {}).forEach(key => {
                    const id = track.drumSamples[key];
                    if (id && ids.indexOf(id) < 0) ids.push(id);
                });
            });
            let loaded = 0;
            for (let i = 0; i < ids.length; i += 1) {
                const record = this.projectSamples.get(ids[i]) || await Samples.get(ids[i]);
                if (record && record.bytes) this.projectSamples.set(ids[i], {bytes: record.bytes, name: record.name || 'audio'});
                const buffer = await this.ensureSample(ids[i]);
                if (buffer) loaded += 1;
            }
            return {total: ids.length, loaded};
        }

        scheduleAudio(track, clip, when, graph, maxDuration) {
            try {
                return this.scheduleAudioUnsafe(track, clip, when, graph, maxDuration);
            } catch (error) {
                if (typeof console !== 'undefined') console.warn('[GMW] 音频片段播放失败', error);
            }
        }

        scheduleAudioUnsafe(track, clip, when, graph, maxDuration) {
            const buffer = this.buffers.get(clip.sampleId);
            if (!buffer) return;
            const ac = graph ? graph.ac : this.ac;
            const dest = this.busFor(track, graph);
            if (!dest) return;
            const beatSeconds = 60 / (this.currentBpm || 120);
            const offset = Math.max(0, clip.offset || 0);
            const rate = audioPlaybackRate(clip);
            const beats = Math.min(clip.dur, maxDuration == null ? Infinity : maxDuration);
            const sourceDuration = Math.min(buffer.duration - offset, beats * beatSeconds * rate);
            if (sourceDuration <= 0) return;
            let sourceBuffer = buffer;
            if (clip.reverse) {
                const reversed = ac.createBuffer(buffer.numberOfChannels, buffer.length, buffer.sampleRate);
                for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
                    const from = buffer.getChannelData(channel);
                    const to = reversed.getChannelData(channel);
                    for (let i = 0; i < from.length; i += 1) to[i] = from[from.length - 1 - i];
                }
                sourceBuffer = reversed;
            }
            const clipGain = ac.createGain ? ac.createGain() : null;
            if (clipGain) {
                clipGain.gain.value = clip.gain == null ? 1 : Core.clamp(Number(clip.gain), 0, 2);
                clipGain.connect(dest.gain);
            }
            const source = ac.createBufferSource();
            source.buffer = sourceBuffer;
            if (source.playbackRate) source.playbackRate.value = rate;
            source.connect(clipGain || dest.gain);
            source.start(when, offset, sourceDuration);
            this.activeSources.push({
                endTime: when + sourceDuration / rate + 0.1,
                stop: time => { try { source.stop(time); } catch (e) { } }
            });
        }

        setMasterVolume(value) {
            this.masterVolume = Core.clamp(value, 0, 1);
            if (this.master) this.master.gain.value = this.masterVolume;
        }

        syncMaster(project) {
            const ac = this.ensure();
            this.setMasterVolume(project.master.vol ?? 0.85);
            const list = enabledFx(project.master.fx, null);
            const sig = fxSignature(list);
            if (sig !== this.masterSig) {
                try { this.masterPanner.disconnect(); } catch (e) { }
                (this.masterFx || []).forEach(module => module.dispose && module.dispose());
                this.masterFx = [];
                list.forEach(fx => {
                    if (fx.on === false) return;
                    const module = buildFxModule(ac, fx, project.bpm);
                    this.masterFx.push({fx, input: module.input, output: module.output, apply: module.apply, dispose: module.dispose});
                });
                let tail = this.masterPanner;
                this.masterFx.forEach(module => {
                    tail.connect(module.input);
                    tail = module.output;
                });
                tail.connect(this.masterComp);
                this.masterSig = sig;
            }
            this.masterFx.forEach((module, i) => { module.fx = list[i]; module.apply(module.fx.params, project.bpm); });
            const pan = Core.clamp(Number(project.master && project.master.pan) || 0, -1, 1);
            if (this.masterPanner && this.masterPanner.pan) this.masterPanner.pan.setTargetAtTime(pan, ac.currentTime, 0.02);
        }

        sync(project) {
            const ac = this.ensure();
            this.project = project;
            this.syncMaster(project);
            const anySolo = project.tracks.some(t => t.solo);
            const soloEffects = anySolo ? soloEffectIds(project) : new Set();
            const failedSolo = Model.soloFailureIds(project);
            const disconnected = Model.disconnectedTrackIds(project);
            const routePlan = soloRoutePlan(project, failedSolo);
            const routeOutput = routeHasOutput(routePlan);
            const alive = new Set();
            project.tracks.forEach(track => {
                alive.add(track.id);
                let bus = this.buses.get(track.id);
                const bypassFx = anySolo && Model.trackType(track) === 'effect' && !track.solo && soloEffects.has(track.id);
                const list = bypassFx ? [] : enabledFx(track.fx, track);
                const sig = fxSignature(list) + (bypassFx ? '|bypass' : '');
                if (bus && bus.sig !== sig) {
                    try { bus.gain.disconnect(); } catch (e) { }
                    bus.modules.forEach(module => module.dispose && module.dispose());
                    this.buses.delete(track.id);
                    bus = null;
                }
                if (!bus) {
                    bus = buildTrackChain(ac, track, this.master, this.reverbSend, project.bpm, bypassFx);
                    bus.sig = sig;
                    this.buses.set(track.id, bus);
                }
                const audible = !track.mute && (!anySolo || track.solo || (Model.trackType(track) === 'effect' && soloEffects.has(track.id)));
                const target = audible && !disconnected.has(track.id) && routeOutput.has(track.id) ? track.vol : 0;
                bus.gain.gain.setTargetAtTime(target, ac.currentTime, 0.02);
                if (bus.panner.pan) bus.panner.pan.setTargetAtTime(track.pan || 0, ac.currentTime, 0.02);
                else if (bus.panner.setPosition) bus.panner.setPosition(track.pan || 0, 0, 1 - Math.abs(track.pan || 0));
                bus.low.gain.setTargetAtTime(track.eq.low || 0, ac.currentTime, 0.03);
                bus.mid.gain.setTargetAtTime(track.eq.mid || 0, ac.currentTime, 0.03);
                bus.high.gain.setTargetAtTime(track.eq.high || 0, ac.currentTime, 0.03);
                bus.send.gain.setTargetAtTime(track.sendOn === false ? 0 : (track.send == null ? 0.1 : track.send), ac.currentTime, 0.03);
                bus.modules.forEach((module, i) => { module.fx = list[i]; module.apply(module.fx.params, project.bpm); });
            });
            project.tracks.forEach(track => {
                const bus = this.buses.get(track.id);
                if (!bus) return;
                try { bus.route.disconnect(); } catch (e) { }
                const routeEntry = routePlan.routes.get(track.id) || {direct: null, sends: []};
                if (!disconnected.has(track.id)) {
                    const direct = routeEntry.direct;
                    const target = direct && direct !== 'master' ? this.buses.get(direct) : null;
                    if (direct === 'master') bus.route.connect(this.master);
                    else if (target) bus.route.connect(target.gain);
                }
                if (!bus.aux) bus.aux = new Map();
                bus.aux.forEach(node => {
                    try { if (bus.analyser && bus.analyser.disconnect) bus.analyser.disconnect(node); } catch (error) { }
                    try { node.disconnect(); } catch (error) { }
                });
                bus.aux.clear();
                (routeEntry.sends || []).forEach(send => {
                    if (!send || !send.targetId) return;
                    if (disconnected.has(track.id) || disconnected.has(send.targetId)) return;
                    const targetTrack = project.tracks.filter(item => item.id === send.targetId)[0];
                    const auxTarget = this.buses.get(send.targetId);
                    if (!auxTarget || !targetTrack || Model.trackType(targetTrack) !== 'effect') return;
                    const sendGain = ac.createGain();
                    sendGain.gain.value = Core.clamp(Number(send.amount) || 0, 0, 2);
                    bus.analyser.connect(sendGain);
                    sendGain.connect(auxTarget.gain);
                    bus.aux.set(send.targetId, sendGain);
                });
            });
            Array.from(this.buses.keys()).forEach(id => {
                if (alive.has(id)) return;
                const bus = this.buses.get(id);
                try { bus.gain.disconnect(); } catch (e) { }
                bus.modules.forEach(module => module.dispose && module.dispose());
                this.buses.delete(id);
            });
        }

        busFor(track, graph) {
            if (graph) return graph.buses.get(track.id);
            return this.buses.get(track.id);
        }

        voice(track, note, when, graph) {
            const ac = graph ? graph.ac : this.ac;
            const dest = this.busFor(track, graph);
            if (!dest) return;
            const inst = instFor(track);
            const shift = Math.round(Number(track.tone && track.tone.transpose) || 0);
            const pitch = Core.clamp(note.pitch + shift, 0, 127);
            const freq = Core.mtof(pitch);
            const dur = Math.max(0.03, Core.beatToTime(note.dur, this.currentBpm || 120));
            try {
                if (inst.kind === 'kit') {
                    const sampleId = track.drumSamples && track.drumSamples[pitch];
                    const buffer = sampleId && this.buffers.get(sampleId);
                    if (buffer) {
                        const source = ac.createBufferSource ? ac.createBufferSource() : null;
                        if (source) {
                            source.buffer = buffer;
                            const gain = ac.createGain ? ac.createGain() : null;
                            if (gain) {
                                gain.gain.value = Core.clamp(note.vel || 0.8, 0, 1) * 0.9;
                                source.connect(gain);
                                gain.connect(dest.gain);
                            } else {
                                source.connect(dest.gain);
                            }
                            source.start(when);
                            this.activeSources.push({
                                endTime: when + buffer.duration + 0.1,
                                stop: time => { try { source.stop(time); } catch (e) { } }
                            });
                        }
                    } else {
                        scheduleDrum(ac, dest.gain, inst, pitch, when, note.vel, graph ? graph.noise : this.noise);
                    }
                }
                else {
                    const source = scheduleSynth(ac, dest.gain, inst, freq, when, dur, note.vel, null);
                    this.activeSources.push(source);
                }
            } catch (error) {
                if (typeof console !== 'undefined') console.warn('[GMW] 发音失败', error);
            }
        }

        audition(track, pitch, vel) {
            const ac = this.ensure();
            this.resume();
            const beat = 0.5;
            this.voice(track, {pitch, start: 0, dur: beat, vel: vel || 0.8}, ac.currentTime + 0.01, null);
        }

        play(project, fromBeat, loopRegion, options) {
            const opts = options || {};
            this.ensure();
            this.resume();
            this.stop(true);
            this.sync(project);
            const ac = this.ac;
            const start = ac.currentTime + 0.07;
            this.currentBpm = project.bpm;
            this.beatDur = 60 / project.bpm;
            this.totalBeats = Model.totalBeats(project);
            const region = loopRegion && loopRegion.on
                ? {on: true, start: Core.clamp(loopRegion.start, 0, this.totalBeats), end: Core.clamp(loopRegion.end, 0.5, this.totalBeats)}
                : {on: false, start: 0, end: this.totalBeats};
            if (region.end <= region.start + 0.25) { region.on = false; region.start = 0; region.end = this.totalBeats; }
            this.loop = region;
            this.anchorTime = start;
            this.anchorBeat = Math.max(0, fromBeat);
            this.scheduledBeat = this.anchorBeat;
            this.playing = true;
            this.metronome = !!opts.metronome;
            this.lastClickBeat = Math.floor(this.anchorBeat);
            this.activeSources = [];
            this.scheduleWindow(this.anchorBeat, this.anchorBeat + 2, true);
            this.timer = setInterval(() => this.tick(), 30);
            return true;
        }

        applyAutomation(beat) {
            const project = this.project;
            if (!project || !this.ac) return;
            const anySolo = project.tracks.some(t => t.solo);
            const soloEffects = anySolo ? soloEffectIds(project) : new Set();
            const fxUpdates = new Map();
            project.tracks.forEach(track => {
                if (!track.automation || !track.automation.length) return;
                const bus = this.buses.get(track.id);
                if (!bus) return;
                const audible = !track.mute && (!anySolo || track.solo || (Model.trackType(track) === 'effect' && soloEffects.has(track.id)));
                track.automation.forEach(auto => {
                    const value = Model.automationValueAt(auto, beat);
                    if (value == null) {
                        if (!Array.isArray(auto.clips) || !auto.clips.length) return;
                        const fallback = Number.isFinite(auto.def) ? auto.def : null;
                        if (fallback == null) return;
                        if (auto.target === 'vol') bus.gain.gain.setTargetAtTime(audible ? fallback : 0, this.ac.currentTime, 0.03);
                        else if (auto.target === 'pan' && bus.panner && bus.panner.pan) bus.panner.pan.setTargetAtTime(fallback, this.ac.currentTime, 0.03);
                        else if (auto.target === 'send') bus.send.gain.setTargetAtTime(fallback, this.ac.currentTime, 0.03);
                        else if (auto.target === 'volume' && Model.trackType(track) === 'effect') bus.gain.gain.setTargetAtTime(audible ? fallback : 0, this.ac.currentTime, 0.03);
                        else if (typeof auto.target === 'string' && auto.target.indexOf('fx:') === 0) {
                            const parts = auto.target.split(':');
                            const module = bus.modules.filter(item => item.fx && item.fx.id === parts[1])[0];
                            if (module && module.apply) { let params = fxUpdates.get(module); if (!params) { params = Object.assign({}, module.fx.params); fxUpdates.set(module, params); } params[parts[2]] = fallback; }
                        }
                        return;
                    }
                    if (auto.target === 'vol') {
                        bus.gain.gain.setTargetAtTime(audible ? value : 0, this.ac.currentTime, 0.03);
                    } else if (auto.target === 'pan' && bus.panner && bus.panner.pan) {
                        bus.panner.pan.setTargetAtTime(value, this.ac.currentTime, 0.03);
                    } else if (auto.target === 'send') {
                        bus.send.gain.setTargetAtTime(value, this.ac.currentTime, 0.03);
                    } else if (auto.target === 'volume' && Model.trackType(track) === 'effect') {
                        bus.gain.gain.setTargetAtTime(audible ? value : 0, this.ac.currentTime, 0.03);
                    } else if (typeof auto.target === 'string' && auto.target.indexOf('fx:') === 0) {
                        const parts = auto.target.split(':');
                        const module = bus.modules.filter(item => item.fx && item.fx.id === parts[1])[0];
                        if (module && module.apply) {
                            let params = fxUpdates.get(module);
                            if (!params) { params = Object.assign({}, module.fx.params); fxUpdates.set(module, params); }
                            params[parts[2]] = value;
                        }
                    }
                });
            });
            fxUpdates.forEach((params, module) => {
                if (module && module.apply) module.apply(params, project.bpm);
            });
        }

        tick() {
            if (!this.playing) return;
            try {
                this.tickUnsafe();
            } catch (error) {
                if (typeof console !== 'undefined') console.warn('[GMW] 播放调度失败', error);
            }
        }

        tickUnsafe() {
            const now = this.ac.currentTime;
            this.applyAutomation(this.position());
            if (this.activeSources.length > 64) {
                this.activeSources = this.activeSources.filter(source => !source.endTime || source.endTime > now - 0.3);
            }
            const lookahead = 0.35;
            let guard = 0;
            while (this.beatTime(this.scheduledBeat) < now + lookahead && guard < 32) {
                const end = this.scheduledBeat + 2;
                this.scheduleWindow(this.scheduledBeat, end, false);
                this.scheduledBeat = end;
                guard += 1;
            }
            if (typeof this.onTick === 'function') this.onTick(this.position());
        }

        beatTime(beat) {
            return this.anchorTime + (beat - this.anchorBeat) * this.beatDur;
        }

        mapBeat(beat) {
            if (!this.loop.on) return beat;
            const len = Math.max(0.25, this.loop.end - this.loop.start);
            return this.loop.start + ((beat - this.loop.start) % len + len) % len;
        }

        position() {
            if (!this.ac) return 0;
            if (!this.playing) return this.lastPosition || 0;
            const latency = Core.clamp(Number(this.ac.outputLatency || this.ac.baseLatency || 0) || 0, 0, 0.25);
            const elapsed = Math.max(0, this.ac.currentTime - latency - this.anchorTime);
            const absolute = this.anchorBeat + elapsed / this.beatDur;
            const pos = this.mapBeat(absolute);
            this.lastPosition = pos;
            return pos;
        }

        scheduleWindow(from, to, fresh) {
            const project = this.project;
            if (!project) return;
            if (!this.loop.on && from >= this.totalBeats) {
                this.lastPosition = this.totalBeats;
                this.stop(true);
                if (typeof this.onEnd === 'function') this.onEnd(this.totalBeats);
                return;
            }
            const when0 = this.beatTime(from);
            const regionStart = this.loop.on ? this.loop.start : 0;
            const regionEnd = this.loop.on ? this.loop.end : this.totalBeats;
            const regionLen = Math.max(0.25, regionEnd - regionStart);

            project.tracks.forEach(track => {
                track.notes.forEach(note => {
                    if (note.start < regionStart || note.start >= regionEnd) return;
                    if (!this.loop.on) {
                        if (note.start >= from && note.start < to) this.voice(track, note, this.beatTime(note.start), null);
                        return;
                    }
                    const base = note.start - regionStart;
                    let k = Math.ceil((from - regionStart - base) / regionLen);
                    for (let guard = 0; guard < 64; guard += 1) {
                        const beat = regionStart + base + k * regionLen;
                        if (beat >= to) break;
                        if (beat >= from) {
                            const when = this.beatTime(beat);
                            const mapped = this.mapBeat(beat);
                            const duration = Math.min(note.dur, regionEnd - mapped);
                            this.voice(track, Object.assign({}, note, {dur: duration}), when, null);
                        }
                        k += 1;
                    }
                });
            });

            project.tracks.forEach(track => {
                (track.audio || []).forEach(clip => {
                    if (!this.loop.on) {
                        if (clip.start >= from && clip.start < to) {
                            this.scheduleAudio(track, clip, this.beatTime(clip.start), null);
                            return;
                        }
                        if (fresh && clip.start < from && clip.start + clip.dur > from) {
                            const skipped = Core.beatToTime(from - clip.start, project.bpm);
                            const offset = (clip.offset || 0) + skipped * audioPlaybackRate(clip);
                            const remaining = Math.max(0.02, clip.dur - (from - clip.start));
                            this.scheduleAudio(track, Object.assign({}, clip, {offset, dur: remaining}), this.beatTime(from), null);
                        }
                        return;
                    }
                    if (fresh) {
                        const mappedFrom = this.mapBeat(from);
                        if (clip.start < mappedFrom && clip.start + clip.dur > mappedFrom) {
                            const skipped = Core.beatToTime(mappedFrom - clip.start, project.bpm);
                            const offset = (clip.offset || 0) + skipped * audioPlaybackRate(clip);
                            const remaining = Math.min(clip.dur - (mappedFrom - clip.start), Math.max(0.02, regionEnd - mappedFrom));
                            this.scheduleAudio(track, Object.assign({}, clip, {offset, dur: remaining}), this.beatTime(from), null, Math.max(0.02, regionEnd - mappedFrom));
                        }
                    }
                    if (clip.start < regionStart || clip.start >= regionEnd) return;
                    const base = clip.start - regionStart;
                    let k = Math.ceil((from - regionStart - base) / regionLen);
                    for (let guard = 0; guard < 64; guard += 1) {
                        const beat = regionStart + base + k * regionLen;
                        if (beat >= to) break;
                        if (beat >= from) {
                            const mapped = this.mapBeat(beat);
                            const room = Math.max(0.02, regionEnd - mapped);
                            this.scheduleAudio(track, clip, this.beatTime(beat), null, room);
                        }
                        k += 1;
                    }
                });
            });

            if (this.metronome) {
                const fromBeat = Math.ceil(from);
                for (let beat = fromBeat; beat < to; beat += 1) {
                    if (beat < 0) continue;
                    const when = this.beatTime(beat);
                    if (when < this.ac.currentTime) continue;
                    const mapped = this.mapBeat(beat);
                    const isBar = Math.abs(mapped % project.beatsPerBar) < 0.001;
                    this.click(when, isBar);
                }
            }
            void when0;
        }

        click(when, accent) {
            const ac = this.ac;
            const osc = ac.createOscillator();
            const gain = ac.createGain();
            osc.frequency.value = accent ? 1760 : 1200;
            gain.gain.setValueAtTime(accent ? 0.16 : 0.09, when);
            gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.04);
            osc.connect(gain);
            gain.connect(this.master);
            osc.start(when);
            osc.stop(when + 0.05);
        }

        stop(keepPosition) {
            if (this.timer) clearInterval(this.timer);
            this.timer = null;
            this.playing = false;
            this.activeSources.forEach(source => {
                try {
                    if (source && source.stop) source.stop(0);
                } catch (e) { }
            });
            this.activeSources = [];
            if (!keepPosition) {
                this.lastPosition = this.loop.on ? this.loop.start : 0;
            }
            this.buses.forEach(bus => {
                try { bus.gain.gain.cancelScheduledValues(this.ac.currentTime); } catch (e) { }
            });
        }

        render(project, options) {
            const opts = options || {};
            const sampleRate = Core.clamp(Number(opts.sampleRate) || 44100, 8000, 96000);
            const bpm = project.bpm;
            const total = Model.totalBeats(project);
            const fromBeat = Math.max(0, Number(opts.fromBeat) || 0);
            const toBeat = Math.min(total, opts.toBeat == null ? total : Number(opts.toBeat));
            const span = Math.max(0.25, toBeat - fromBeat);
            const tail = opts.tail == null ? 1.6 : opts.tail;
            const seconds = Core.beatToTime(span, bpm) + tail;
            const Ctor = typeof window !== 'undefined' && (window.OfflineAudioContext || window.webkitOfflineAudioContext);
            if (!Ctor) return Promise.reject(new Error('这个浏览器不支持离线渲染'));
            const ac = new Ctor(2, Math.ceil(seconds * sampleRate), sampleRate);
            const noise = makeNoise(ac, 2);
            const master = ac.createGain();
            master.gain.value = project.master.vol == null ? 0.85 : project.master.vol;
            const comp = ac.createDynamicsCompressor();
            comp.threshold.value = -12;
            comp.knee.value = 8;
            comp.ratio.value = 3;
            comp.attack.value = 0.004;
            comp.release.value = 0.22;
            const masterPan = ac.createStereoPanner ? ac.createStereoPanner() : null;
            let masterTail = master;
            if (masterPan) {
                masterPan.pan.value = Core.clamp(Number(project.master && project.master.pan) || 0, -1, 1);
                master.connect(masterPan);
                masterTail = masterPan;
            }
            enabledFx(project.master.fx, null).forEach(fx => {
                if (opts.masterFx === false) return;
                if (fx.on === false) return;
                const module = buildFxModule(ac, fx, bpm);
                masterTail.connect(module.input);
                masterTail = module.output;
            });
            masterTail.connect(comp);
            comp.connect(ac.destination);
            const reverb = ac.createConvolver();
            reverb.buffer = makeImpulse(ac);
            const send = ac.createGain();
            send.gain.value = 0.9;
            send.connect(reverb);
            reverb.connect(master);

            const anySolo = project.tracks.some(t => t.solo);
            const soloEffects = anySolo ? soloEffectIds(project) : new Set();
            const failedSolo = Model.soloFailureIds(project);
            const disconnected = Model.disconnectedTrackIds(project);
            const routePlan = opts.onlyTrackId ? Model.routePlan(project) : soloRoutePlan(project, failedSolo);
            const routeOutput = routeHasOutput(routePlan);
            const renderList = renderTracks(project, opts.onlyTrackId);
            const anySoloTrack = project.tracks.some(t => t.solo);
            const audibleList = renderList.filter(track => (opts.onlyTrackId
                ? track.id === opts.onlyTrackId && !track.mute
                : (!track.mute && (!anySoloTrack || track.solo || (Model.trackType(track) === 'effect' && soloEffects.has(track.id))))));
            const automationList = renderList;
            const graph = {ac, buses: new Map(), noise};
            renderList.forEach(track => {
                const bypassFx = !opts.onlyTrackId && anySolo && Model.trackType(track) === 'effect' && !track.solo && soloEffects.has(track.id);
                const bus = buildTrackChain(ac, track, master, send, bpm, bypassFx);
                const audible = opts.onlyTrackId ? !track.mute : (!track.mute && (!anySolo || track.solo || (Model.trackType(track) === 'effect' && soloEffects.has(track.id))));
                bus.gain.gain.value = audible && !disconnected.has(track.id) && routeOutput.has(track.id) ? track.vol : 0;
                if (bus.panner.pan) bus.panner.pan.value = track.pan || 0;
                bus.low.gain.value = track.eq.low || 0;
                bus.mid.gain.value = track.eq.mid || 0;
                bus.high.gain.value = track.eq.high || 0;
                bus.send.gain.value = track.sendOn === false ? 0 : (track.send == null ? 0.1 : track.send);
                graph.buses.set(track.id, bus);
            });

            renderList.forEach(track => {
                const bus = graph.buses.get(track.id);
                if (!bus) return;
                const routeEntry = routePlan.routes.get(track.id) || {direct: null, sends: []};
                if (!disconnected.has(track.id)) {
                    const direct = routeEntry.direct;
                    const target = direct && direct !== 'master' ? graph.buses.get(direct) : null;
                    if (direct === 'master') bus.route.connect(master);
                    else if (target) bus.route.connect(target.gain);
                }
                (routeEntry.sends || []).forEach(send => {
                    if (!send || !send.targetId) return;
                    if (disconnected.has(track.id) || disconnected.has(send.targetId)) return;
                    const targetTrack = project.tracks.filter(item => item.id === send.targetId)[0];
                    const auxTarget = graph.buses.get(send.targetId);
                    if (!auxTarget || !targetTrack || Model.trackType(targetTrack) !== 'effect') return;
                    const sendGain = ac.createGain();
                    sendGain.gain.value = Core.clamp(Number(send.amount) || 0, 0, 2);
                    bus.analyser.connect(sendGain);
                    sendGain.connect(auxTarget.gain);
                });
            });

            const beatTime = beat => Core.beatToTime(beat - fromBeat, bpm);
            const step = Math.max(0.25, (toBeat - fromBeat) / 2048);
            const fxEvents = new Map();
            automationList.forEach(track => {
                const bus = graph.buses.get(track.id);
                if (!bus) return;
                const audible = opts.onlyTrackId ? !track.mute : (!track.mute && (!anySoloTrack || track.solo || (Model.trackType(track) === 'effect' && soloEffects.has(track.id))));
                (track.automation || []).forEach(auto => {
                    const points = (auto.points || []).slice().sort((a, b) => a.beat - b.beat);
                    if (!points.length) return;
                    const segments = automationSegments(auto.clips || [], fromBeat, toBeat);
                    const valueAt = beat => Model.automationValueAt(auto, beat);
                    const volume = auto.target === 'vol' || (auto.target === 'volume' && Model.trackType(track) === 'effect');
                    const param = volume ? bus.gain.gain
                        : auto.target === 'pan' ? (bus.panner && bus.panner.pan)
                            : auto.target === 'send' && track.sendOn !== false ? bus.send.gain : null;
                    if (param) {
                        const fallback = Number.isFinite(auto.def) ? auto.def : param.value;
                        const curved = points.some(point => point.curve);
                        segments.forEach(({start, end, active}) => {
                            const startValue = active ? valueAt(start) : fallback;
                            param.setValueAtTime(volume && !audible ? 0 : startValue, beatTime(start));
                            if (!active) return;
                            const beats = new Set(points.filter(point => point.beat > start && point.beat < end).map(point => point.beat));
                            if (curved) {
                                for (let beat = start + step; beat < end; beat += step) beats.add(beat);
                            }
                            beats.add(end);
                            Array.from(beats).sort((a, b) => a - b).forEach(beat => {
                                const value = valueAt(beat);
                                param.linearRampToValueAtTime(volume && !audible ? 0 : value, beatTime(beat));
                            });
                        });
                        return;
                    }
                    if (typeof auto.target !== 'string' || auto.target.indexOf('fx:') !== 0) return;
                    const parts = auto.target.split(':');
                    const module = bus.modules.filter(item => item.fx && item.fx.id === parts[1])[0];
                    if (!module || !module.apply) return;
                    const fallback = Number.isFinite(auto.def) ? auto.def : module.fx.params[parts[2]];
                    const queue = (beat, value) => {
                        const time = beatTime(beat);
                        let times = fxEvents.get(module);
                        if (!times) {
                            times = new Map();
                            fxEvents.set(module, times);
                        }
                        let params = times.get(time);
                        if (!params) {
                            params = {};
                            times.set(time, params);
                        }
                        params[parts[2]] = value;
                    };
                    segments.forEach(({start, end, active}) => {
                        if (!active) {
                            queue(start, fallback);
                            return;
                        }
                        const beats = new Set([start]);
                        points.forEach(point => { if (point.beat > start && point.beat < end) beats.add(point.beat); });
                        for (let beat = start + step; beat < end; beat += step) beats.add(beat);
                        if (end === toBeat) beats.add(end);
                        Array.from(beats).sort((a, b) => a - b).forEach(beat => queue(beat, valueAt(beat)));
                    });
                });
            });
            fxEvents.forEach((times, module) => {
                const current = Object.assign({}, module.fx.params);
                Array.from(times.keys()).sort((a, b) => a - b).forEach(time => {
                    Object.assign(current, times.get(time));
                    fxClock = time;
                    module.apply(Object.assign({}, current), bpm);
                });
            });
            fxClock = null;

            const overlap = item => {
                const start = Math.max(item.start, fromBeat);
                const end = Math.min(item.start + item.dur, toBeat);
                return end > start ? {start, dur: end - start} : null;
            };
            const savedBpm = this.currentBpm;
            this.currentBpm = bpm;
            try {
                audibleList.forEach(track => {
                    (track.audio || []).forEach(clip => {
                        const slice = overlap(clip);
                        if (!slice) return;
                        const skipped = Core.beatToTime(slice.start - clip.start, bpm);
                        const offset = (clip.offset || 0) + skipped * audioPlaybackRate(clip);
                        this.scheduleAudio(track, {...clip, ...slice, offset}, beatTime(slice.start), graph);
                    });
                });
                audibleList.forEach(track => {
                    track.notes.forEach(note => {
                        const slice = overlap(note);
                        if (slice) this.voice(track, {...note, ...slice}, beatTime(slice.start), graph);
                    });
                });
            } finally {
                this.currentBpm = savedBpm;
            }
            return ac.startRendering();
        }

        dispose() {
            this.stop(true);
            if (this.ac && this.ac.close) {
                try { this.ac.close(); } catch (e) { }
            }
            this.ac = null;
            this.buses.clear();
            this.activeSources = [];
        }
    }

    const sampleIds = project => {
        const ids = [];
        (project.tracks || []).forEach(track => {
            (track.audio || []).forEach(clip => { if (clip.sampleId && ids.indexOf(clip.sampleId) < 0) ids.push(clip.sampleId); });
            Object.keys(track.drumSamples || {}).forEach(key => {
                const id = track.drumSamples[key];
                if (id && ids.indexOf(id) < 0) ids.push(id);
            });
        });
        return ids;
    };

    const renderTracks = (project, onlyTrackId) => {
        const tracks = project.tracks || [];
        if (onlyTrackId) {
            const byId = new Map(tracks.map(track => [track.id, track]));
            const plan = Model.routePlan(project);
            const ids = new Set();
            const add = id => {
                if (!id || ids.has(id)) return;
                const track = byId.get(id);
                if (!track) return;
                ids.add(id);
                const entry = plan.routes.get(id);
                if (!entry) return;
                if (entry.direct && entry.direct !== 'master') add(entry.direct);
                (entry.sends || []).forEach(send => {
                    if (send && send.targetId) add(send.targetId);
                });
            };
            add(onlyTrackId);
            return tracks.filter(track => ids.has(track.id));
        }
        const anySolo = tracks.some(track => track.solo);
        const effects = anySolo ? soloEffectIds(project) : new Set();
        return tracks.filter(track => {
            if (track.mute) return false;
            if (!anySolo) return true;
            return track.solo || (Model.trackType(track) === 'effect' && effects.has(track.id));
        });
    };

    return {INSTRUMENTS, instOf, instFor, isDrumInst, sampleIds, renderTracks, MusicEngine};
})();


/* GMW · 小部件：DOM 助手、配色、旋钮 */
const Widgets = (() => {
    const DARK = {
        panel: '#14141a', row: '#1b1b22', blackRow: '#141419', rowActive: '#24242e', grid: '#2a2a35', gridFaint: '#232330',
        bar: '#43434f', line: '#33333f', text: '#e9e9f0', dim: '#8d8d9c', ruler: '#0f0f14',
        keyboard: '#0d0d12', scaleRow: '#1d2836', scaleRowDark: '#17202c',
        loopFill: 'rgba(78,161,255,0.08)', velBg: '#101014', accentWarm: '#ffb454'
    };

    const LIGHT = {
        panel: '#f6f6f9', row: '#fbfbfd', blackRow: '#ececf2', rowActive: '#e4e6f0', grid: '#d8d8e2', gridFaint: '#e6e6ee',
        bar: '#b9b9c8', line: '#d0d0da', text: '#1c1c22', dim: '#6b6b7a', ruler: '#efeff4',
        keyboard: '#e6e6ee', scaleRow: '#e8f0fb', scaleRowDark: '#dfe8f5',
        loopFill: 'rgba(30,110,220,0.08)', velBg: '#f0f0f5', accentWarm: '#d98324'
    };

    const parseColor = value => {
        const text = String(value || '').trim();
        if (/^#[0-9a-f]{3}$/i.test(text)) {
            return [parseInt(text[1] + text[1], 16), parseInt(text[2] + text[2], 16), parseInt(text[3] + text[3], 16)];
        }
        if (/^#[0-9a-f]{6}$/i.test(text)) {
            return [parseInt(text.slice(1, 3), 16), parseInt(text.slice(3, 5), 16), parseInt(text.slice(5, 7), 16)];
        }
        const m = /rgba?\(([^)]+)\)/.exec(text);
        if (m) {
            const parts = m[1].split(',').map(Number);
            if (parts.length >= 3) return parts.slice(0, 3);
        }
        return null;
    };

    const el = (tag, props, children) => {
        const node = document.createElement(tag);
        if (props) {
            Object.keys(props).forEach(key => {
                const value = props[key];
                if (value == null) return;
                if (key === 'class') node.className = value;
                else if (key === 'text') node.textContent = value;
                else if (key === 'html') node.innerHTML = value;
                else if (key === 'style') node.style.cssText = value;
                else if (key.indexOf('on') === 0 && typeof value === 'function') {
                    node.addEventListener(key.slice(2).toLowerCase(), value);
                } else if (key === 'selected' || key === 'checked' || key === 'disabled') {
                    node[key] = !!value;
                } else {
                    node.setAttribute(key, value);
                }
            });
        }
        (children || []).forEach(child => {
            if (child == null || child === false) return;
            node.append(child.nodeType ? child : document.createTextNode(String(child)));
        });
        return node;
    };

    const option = (value, label, selected) => {
        const node = document.createElement('option');
        node.value = String(value);
        node.textContent = label;
        if (selected) node.selected = true;
        return node;
    };

    const fmtFreq = value => {
        const v = Number(value) || 0;
        return v >= 1000 ? (v / 1000).toFixed(v >= 10000 ? 0 : 1) + 'k' : String(Math.round(v));
    };

    const fmtDb = value => (value > 0 ? '+' : '') + Number(value).toFixed(1);

    const fmtValue = (kind, value) => {
        const v = Number(value) || 0;
        if (kind === 'pct') return Math.round(v * 100) + '%';
        if (kind === 'db') return (v > 0 ? '+' : '') + v.toFixed(1);
        if (kind === 'hz') return (Math.abs(v) < 10 ? v.toFixed(2) : v.toFixed(1)) + 'Hz';
        if (kind === 'ms') return v < 1 ? Math.round(v * 1000) + 'ms' : v.toFixed(2) + 's';
        if (kind === 'sec') return v.toFixed(v < 1 ? 3 : 2) + 's';
        if (kind === 'freq') return v >= 1000 ? (v / 1000).toFixed(v >= 10000 ? 0 : 1) + 'k' : Math.round(v) + 'Hz';
        if (kind === 'ratio') return v.toFixed(1) + ':1';
        if (kind === 'num0') return String(Math.round(v));
        if (kind === 'num1') return v.toFixed(1);
        return String(Math.round(v * 100) / 100);
    };

    const polar = (cx, cy, r, angleDeg) => {
        const rad = (angleDeg - 90) * Math.PI / 180;
        return {x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad)};
    };

    const arcPath = (cx, cy, r, from, to) => {
        const start = polar(cx, cy, r, to);
        const end = polar(cx, cy, r, from);
        const large = Math.abs(to - from) <= 180 ? 0 : 1;
        return 'M ' + start.x.toFixed(2) + ' ' + start.y.toFixed(2) +
            ' A ' + r + ' ' + r + ' 0 ' + large + ' 0 ' + end.x.toFixed(2) + ' ' + end.y.toFixed(2);
    };

    class Knob {
        constructor(options) {
            const opts = options || {};
            this.label = opts.label || '';
            this.min = opts.min == null ? 0 : opts.min;
            this.max = opts.max == null ? 1 : opts.max;
            this.step = opts.step || 0.01;
            this.defaultValue = opts.value == null ? this.min : opts.value;
            this.value = this.defaultValue;
            this.format = opts.format || (v => String(Math.round(v * 100) / 100));
            this.onInput = opts.onInput || (() => {});
            this.onCommit = opts.onCommit || (() => {});
            this.size = opts.size || 46;
            this.compact = !!opts.compact;

            const cx = 24;
            const cy = 24;
            const r = 18;
            const startAngle = -135;
            const endAngle = 135;
            this.angles = {start: startAngle, end: endAngle};
            this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            this.svg.setAttribute('viewBox', '0 0 48 48');
            this.svg.setAttribute('width', String(this.size));
            this.svg.setAttribute('height', String(this.size));
            const track = document.createElementNS('http://www.w3.org/2000/svg', 'path');
            track.setAttribute('d', arcPath(cx, cy, r, startAngle, endAngle));
            track.setAttribute('class', 'gmw-knob-track');
            this.fill = document.createElementNS('http://www.w3.org/2000/svg', 'path');
            this.fill.setAttribute('class', 'gmw-knob-fill');
            this.pointer = document.createElementNS('http://www.w3.org/2000/svg', 'line');
            this.pointer.setAttribute('class', 'gmw-knob-ptr');
            this.svg.append(track, this.fill, this.pointer);
            this.valueLabel = el('span', {class: 'gmw-knob-val'});
            this.element = el('div', {class: 'gmw-knob' + (this.compact ? ' compact' : '')}, [
                this.svg, this.valueLabel, el('span', {class: 'gmw-knob-lbl', text: this.label})
            ]);
            this.bind();
            this.render();
        }

        bind() {
            const element = this.element;
            let startY = 0;
            let startValue = 0;
            let dragging = false;

            element.addEventListener('pointerdown', event => {
                event.preventDefault();
                event.stopPropagation();
                dragging = true;
                startY = event.clientY;
                startValue = this.value;
                element.setPointerCapture(event.pointerId);
            });

            element.addEventListener('pointermove', event => {
                if (!dragging) return;
                const dy = startY - event.clientY;
                const range = this.max - this.min;
                this.setValue(startValue + (dy / 130) * range, true);
            });

            const finish = () => {
                if (!dragging) return;
                dragging = false;
                this.onCommit(this.value);
            };
            element.addEventListener('pointerup', finish);
            element.addEventListener('pointercancel', finish);

            element.addEventListener('dblclick', () => {
                this.setValue(this.defaultValue, true);
                this.onCommit(this.value);
            });
        }

        setValue(value, live) {
            const stepped = Math.round(value / this.step) * this.step;
            this.value = Core.clamp(Number(stepped.toFixed(6)), this.min, this.max);
            this.render();
            this.onInput(this.value, !!live);
        }

        render() {
            const span = this.max - this.min || 1;
            const ratio = Core.clamp((this.value - this.min) / span, 0, 1);
            const angle = this.angles.start + (this.angles.end - this.angles.start) * ratio;
            this.fill.setAttribute('d', arcPath(24, 24, 18, this.angles.start, angle));
            const tip = polar(24, 24, 18, angle);
            const inner = polar(24, 24, 6, angle);
            this.pointer.setAttribute('x1', inner.x.toFixed(2));
            this.pointer.setAttribute('y1', inner.y.toFixed(2));
            this.pointer.setAttribute('x2', tip.x.toFixed(2));
            this.pointer.setAttribute('y2', tip.y.toFixed(2));
            this.valueLabel.textContent = this.format(this.value);
        }
    }

    const readTheme = host => {
        let colors = DARK;
        let accent = '#4ea1ff';
        try {
            const cs = window.getComputedStyle(host);
            const read = (...names) => {
                for (let i = 0; i < names.length; i += 1) {
                    const value = cs.getPropertyValue(names[i]).trim();
                    if (value) return value;
                }
                return '';
            };
            const panelValue = read('--g-panel', '--g-bg-elev', '--g-surface', '--g-bg');
            const panel = parseColor(panelValue);
            if (panel) {
                const luminance = (panel[0] * 0.299 + panel[1] * 0.587 + panel[2] * 0.114) / 255;
                colors = luminance > 0.6 ? LIGHT : DARK;
            }
            colors = Object.assign({}, colors);
            const accentValue = read('--g-accent', '--g-accent-strong', '--g-primary');
            if (accentValue) accent = accentValue;
            const text = read('--g-text', '--g-fg');
            const line = read('--g-line', '--g-border', '--g-separator');
            const dim = read('--g-text-dim', '--g-text-secondary', '--g-muted');
            const bg = read('--g-bg', '--g-bg-base', '--g-background');
            if (text) colors.text = text;
            if (line) colors.line = line;
            if (dim) colors.dim = dim;
            if (bg) colors.bg = bg;
            if (panelValue) colors.panelValue = panelValue;
        } catch (error) { }
        colors.accent = accent;
        return colors;
    };

    return {DARK, LIGHT, el, option, parseColor, readTheme, fmtFreq, fmtDb, fmtValue, Knob};
})();


/* GMW · 钢琴卷帘：绘制与编辑（画/选/拖/改长度/框选/力度） */
const PianoRoll = (() => {
    const KEY_W = 54;
    const RULER_H = 22;
    const MIN_NOTE_H = 9;
    const MAX_NOTE_H = 22;

    const clampPitch = pitch => Core.clamp(pitch, 0, 127);

    class Roll {
        constructor(options) {
            this.canvas = options.canvas;
            this.velCanvas = options.velCanvas;
            this.state = options.state;
            this.onChange = options.onChange || (() => {});
            this.onEdit = options.onEdit || (() => {});
            this.onNoteAdded = options.onNoteAdded || null;
            this.onAudition = options.onAudition || (() => {});
            this.onSeek = options.onSeek || (() => {});
            this.onLoop = options.onLoop || null;
            this.onNoteMenu = options.onNoteMenu || null;
            this.onSelectionMenu = options.onSelectionMenu || null;
            this.ctx = this.canvas.getContext('2d');
            this.velCtx = this.velCanvas.getContext('2d');
            this.drag = null;
            this.pointers = new Map();
            this.pinch = null;
            this.hover = null;
            this.dirty = true;
            this.bind();
            this.resize();
            this.render();
        }


        get width() { return this.canvas.width / (this.dpr || 1); }

        get height() { return this.canvas.height / (this.dpr || 1); }

        get ppb() { return 4 * this.state.zoom * 10; }

        gridStep() { return this.state.snapOn ? this.state.snap : 0.0625; }

        zoomLimits() {
            const step = this.gridStep();
            const min = Math.max(0.3, 6 / (step * 40));
            const max = Math.min(4, 260 / (step * 40));
            return {min, max};
        }

        noteRect(note) {
            const step = this.gridStep();
            const col = Math.round(note.start / step);
            const cols = Math.max(1, Math.round(note.dur / step));
            return {x: this.xOf(col * step), w: cols * step * this.ppb, col, cols};
        }

        get noteH() { return Math.round(Core.clamp(this.state.noteH || 14, MIN_NOTE_H, MAX_NOTE_H)); }

        get gridW() { return this.state.snap > 0 ? this.state.snap * this.ppb : 8; }

        get visiblePitches() { return Math.max(1, Math.floor((this.height - RULER_H) / this.noteH)); }

        get topPitch() {
            const raw = Number.isFinite(this.state.topPitch) ? this.state.topPitch : 84;
            return Core.clamp(Math.round(raw), this.visiblePitches, 127);
        }

        yOf(pitch) { return RULER_H + (this.topPitch - pitch) * this.noteH; }

        pitchAt(y) { return Math.round(this.topPitch - (y - RULER_H) / this.noteH - 0.5); }

        xOf(beat) { return KEY_W + (beat - this.state.scrollBeat) * this.ppb; }

        beatAt(x) { return this.state.scrollBeat + (x - KEY_W) / this.ppb; }

        resize() {
            const rect = this.canvas.parentElement.getBoundingClientRect();
            const width = Math.max(320, Math.floor(rect.width));
            const height = Math.max(220, Math.floor(rect.height));
            this.dpr = Math.min(2, window.devicePixelRatio || 1);
            this.canvas.width = Math.floor(width * this.dpr);
            this.canvas.height = Math.floor(height * this.dpr);
            this.canvas.style.width = width + 'px';
            this.canvas.style.height = height + 'px';
            this.velCanvas.width = Math.floor(width * this.dpr);
            this.velCanvas.height = Math.floor(84 * this.dpr);
            this.velCanvas.style.width = width + 'px';
            this.velCanvas.style.height = '84px';
            this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
            this.velCtx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
            this.render();
        }


        get project() { return this.state.project; }

        get track() {
            return this.project.tracks.filter(t => t.id === this.state.activeTrackId)[0] || this.project.tracks[0] || null;
        }

        isSelected(trackId, noteId) {
            return this.state.selection.some(s => s.trackId === trackId && s.noteId === noteId);
        }

        selectedNotes() {
            const out = [];
            this.state.selection.forEach(sel => {
                const track = this.project.tracks.filter(t => t.id === sel.trackId)[0];
                if (!track) return;
                const note = track.notes.filter(n => n.id === sel.noteId)[0];
                if (note) out.push({track, note});
            });
            return out;
        }

        setSelection(list) {
            this.state.selection = list;
            this.onChange();
            this.render();
        }

        selectAll() {
            const track = this.track;
            if (!track) return;
            this.setSelection(track.notes.map(note => ({trackId: track.id, noteId: note.id})));
        }

        clipRange() {
            const edit = this.state.clipEdit;
            if (!edit) return null;
            if (edit.trackId !== (this.state.activeTrackId || edit.trackId)) return null;
            return {start: edit.start, end: edit.end};
        }

        hitTest(x, y) {
            for (let t = this.project.tracks.length - 1; t >= 0; t -= 1) {
                const track = this.project.tracks[t];
                for (let i = track.notes.length - 1; i >= 0; i -= 1) {
                    const note = track.notes[i];
                    const range = this.clipRange();
                    if (range && (note.start < range.start - 1e-6 || note.start >= range.end - 1e-6)) continue;
                    const rect = this.noteRect(note);
                    const nx = rect.x;
                    const nw = Math.max(4, rect.w);
                    const ny = this.yOf(note.pitch);
                    if (x >= nx && x <= nx + nw && y >= ny && y <= ny + this.noteH - 1) {
                        return {track, note, nx, nw, ny};
                    }
                }
            }
            return null;
        }


        addNoteAt(beat, pitch, dur) {
            const track = this.track;
            if (!track) return;
            const snap = this.gridStep();
            const start = Math.max(0, Math.round(beat / snap) * snap);
            const length = dur && dur > 0 ? Math.max(snap, Math.round(dur / snap) * snap) : snap;
            const note = Model.addNote(track, clampPitch(pitch), start, length, 0.8);
            this.setSelection([{trackId: track.id, noteId: note.id}]);
            if (this.onNoteAdded) this.onNoteAdded(note);
            this.onEdit();
            this.onAudition(track, note.pitch);
            return note;
        }

        deleteSelection() {
            const list = this.selectedNotes();
            if (!list.length) return;
            list.forEach(({track, note}) => {
                track.notes = track.notes.filter(n => n.id !== note.id);
            });
            this.setSelection([]);
            this.onEdit();
        }


        render() {
            const ctx = this.ctx;
            ctx.setTransform(this.dpr || 1, 0, 0, this.dpr || 1, 0, 0);
            const state = this.state;
            const project = this.project;
            const width = this.width;
            const height = this.height;
            const zoomLimits = this.zoomLimits();
            this.state.zoom = Core.clamp(Number(this.state.zoom) || 1, zoomLimits.min, zoomLimits.max);
            const totalBeats = Model.totalBeats(this.project);
            const visibleBeats = Math.max(0.5, (width - KEY_W) / this.ppb);
            this.state.scrollBeat = Core.clamp(Number(this.state.scrollBeat) || 0, 0, Math.max(0, totalBeats - visibleBeats));
            const colors = state.colors || {};
            const bg = colors.panel || '#17171d';
            const line = colors.line || '#2b2b36';
            const text = colors.text || '#e8e8ef';
            const dim = colors.dim || '#8a8a9a';
            const accent = colors.accent || '#4ea1ff';
            ctx.clearRect(0, 0, width, height);
            ctx.fillStyle = bg;
            ctx.fillRect(0, 0, width, height);
            if (!project) return;

            const bpb = project.beatsPerBar;
            const top = this.topPitch;
            const bottom = top - Math.ceil((height - RULER_H) / this.noteH);
            const firstBeat = Math.max(0, this.beatAt(KEY_W));
            const lastBeat = Math.min(this.beatAt(width), Model.totalBeats(this.project));

            for (let pitch = bottom; pitch <= top; pitch += 1) {
                const y = this.yOf(pitch);
                const isBlack = [1, 3, 6, 8, 10].indexOf(Core.pc(pitch)) >= 0;
                ctx.fillStyle = isBlack ? (colors.blackRow || '#141419') : (colors.row || '#1b1b22');
                if (state.keyHighlight && Theory.inScale(pitch, project.key.root, project.key.mode)) {
                    ctx.fillStyle = isBlack ? (colors.scaleRowDark || '#182233') : (colors.scaleRow || '#1d2836');
                }
                ctx.fillRect(KEY_W, y, width - KEY_W, this.noteH);
                if (Core.pc(pitch) === 0) {
                    ctx.strokeStyle = line;
                    ctx.beginPath();
                    ctx.moveTo(KEY_W, y + this.noteH - 0.5);
                    ctx.lineTo(width, y + this.noteH - 0.5);
                    ctx.stroke();
                }
            }

            const step = this.gridStep();
            if (step * this.ppb >= 7) {
                ctx.strokeStyle = colors.gridFaint || '#232330';
                ctx.lineWidth = 1;
                ctx.beginPath();
                for (let col = Math.ceil(firstBeat / step); col * step <= lastBeat; col += 1) {
                    const x = this.xOf(col * step);
                    ctx.moveTo(x, RULER_H);
                    ctx.lineTo(x, height);
                }
                ctx.stroke();
            }
            ctx.strokeStyle = colors.grid || '#33333f';
            ctx.beginPath();
            for (let beat = Math.ceil(firstBeat); beat <= lastBeat; beat += 1) {
                if (beat % bpb === 0) continue;
                const x = this.xOf(beat);
                ctx.moveTo(x, RULER_H);
                ctx.lineTo(x, height);
            }
            ctx.stroke();
            ctx.strokeStyle = colors.bar || '#4a4a5a';
            ctx.beginPath();
            for (let bar = Math.ceil(firstBeat / bpb) * bpb; bar <= lastBeat; bar += bpb) {
                const x = this.xOf(bar);
                ctx.moveTo(x, RULER_H);
                ctx.lineTo(x, height);
            }
            ctx.stroke();

            if (state.loop && state.loop.on) {
                ctx.fillStyle = colors.loopFill || 'rgba(78,161,255,0.08)';
                const lx = this.xOf(state.loop.start);
                const lw = (state.loop.end - state.loop.start) * this.ppb;
                ctx.fillRect(Math.max(KEY_W, lx), RULER_H, lw, height - RULER_H);
            }

            const clipRange = this.clipRange();
            if (clipRange) {
                const visibleBeats = Math.max(0.25, (width - KEY_W) / this.ppb);
                const maxScroll = Math.max(clipRange.start, clipRange.end - visibleBeats + 0.5);
                this.state.scrollBeat = Core.clamp(this.state.scrollBeat, clipRange.start, maxScroll);
                ctx.fillStyle = 'rgba(0,0,0,0.45)';
                const left = this.xOf(clipRange.start);
                const right = this.xOf(clipRange.end);
                if (left > KEY_W) ctx.fillRect(KEY_W, RULER_H, left - KEY_W, height - RULER_H);
                if (right < width) ctx.fillRect(Math.max(KEY_W, right), RULER_H, width - Math.max(KEY_W, right), height - RULER_H);
            }

            project.tracks.forEach(track => {
                const isActive = track.id === state.activeTrackId;
                if (!isActive && state.ghost === false) return;
                track.notes.forEach(note => {
                    if (clipRange && (note.start < clipRange.start - 1e-6 || note.start >= clipRange.end - 1e-6)) return;
                    const rect = this.noteRect(note);
                    const x = rect.x;
                    const w = Math.max(3, rect.w);
                    const y = this.yOf(note.pitch);
                    if (x > width || x + w < KEY_W) return;
                    if (y + this.noteH < RULER_H || y > height) return;
                    const selected = this.isSelected(track.id, note.id);
                    ctx.globalAlpha = isActive ? 1 : 0.18;
                    ctx.fillStyle = track.color || '#4ea1ff';
                    ctx.globalAlpha *= 0.35 + note.vel * 0.65;
                    ctx.fillRect(x, y + 1, w, this.noteH - 2);
                    if (selected) {
                        ctx.globalAlpha = 1;
                        ctx.strokeStyle = '#ffffff';
                        ctx.lineWidth = 1.5;
                        ctx.strokeRect(x + 0.5, y + 1.5, w - 1, this.noteH - 3);
                        if (isActive) {
                            const cy = y + this.noteH / 2;
                            [x, x + w].forEach(hx => {
                                ctx.beginPath();
                                ctx.arc(hx, cy, 7, 0, Math.PI * 2);
                                ctx.fillStyle = '#23282f';
                                ctx.fill();
                                ctx.strokeStyle = '#ffffff';
                                ctx.lineWidth = 1.5;
                                ctx.stroke();
                            });
                        }
                    } else if (isActive && w > 26) {
                        ctx.globalAlpha = 0.85;
                        ctx.fillStyle = 'rgba(0,0,0,0.55)';
                        ctx.font = '9px system-ui, sans-serif';
                        const label = Model.DRUM_NAMES[note.pitch] || Core.midiName(note.pitch);
                        if (state.showNoteNames !== false) ctx.fillText(label, x + 3, y + this.noteH - 4);
                    }
                    ctx.globalAlpha = 1;
                });
            });

            if (this.drag && this.drag.mode === 'box') {
                const box = this.boxRect();
                ctx.fillStyle = 'rgba(78,161,255,0.12)';
                ctx.strokeStyle = accent;
                ctx.fillRect(box.x, box.y, box.w, box.h);
                ctx.strokeRect(box.x + 0.5, box.y + 0.5, box.w, box.h);
            }

            ctx.fillStyle = colors.ruler || '#101015';
            ctx.fillRect(0, 0, width, RULER_H);
            ctx.strokeStyle = line;
            ctx.beginPath();
            ctx.moveTo(0, RULER_H + 0.5);
            ctx.lineTo(width, RULER_H + 0.5);
            ctx.stroke();
            ctx.fillStyle = dim;
            ctx.font = '10px system-ui, sans-serif';
            for (let bar = Math.ceil(firstBeat / bpb) * bpb; bar <= lastBeat; bar += bpb) {
                const x = this.xOf(bar);
                ctx.fillText(String(Math.floor(bar / bpb) + 1), x + 3, 14);
                ctx.strokeStyle = colors.bar || '#4a4a5a';
                ctx.beginPath();
                ctx.moveTo(x, 0);
                ctx.lineTo(x, RULER_H);
                ctx.stroke();
            }

            if (state.loop && state.loop.on) {
                const sx = this.xOf(state.loop.start);
                const ex = this.xOf(state.loop.end);
                ctx.fillStyle = colors.accent || '#4ea1ff';
                [sx, ex].forEach(x => {
                    if (x < KEY_W) return;
                    ctx.beginPath();
                    ctx.moveTo(x - 4, 0);
                    ctx.lineTo(x + 4, 0);
                    ctx.lineTo(x, 6);
                    ctx.closePath();
                    ctx.fill();
                });
            }

            ctx.fillStyle = colors.keyboard || '#0e0e13';
            ctx.fillRect(0, RULER_H, KEY_W, height - RULER_H);
            for (let pitch = bottom; pitch <= top; pitch += 1) {
                const y = this.yOf(pitch);
                const black = [1, 3, 6, 8, 10].indexOf(Core.pc(pitch)) >= 0;
                ctx.fillStyle = black ? '#1a1a20' : '#e7e7ee';
                ctx.fillRect(0, y + 0.5, black ? KEY_W * 0.62 : KEY_W - 1, this.noteH - 1);
                if (!black && (Core.pc(pitch) === 0 || pitch === this.state.previewPitch)) {
                    ctx.fillStyle = '#55556a';
                    ctx.font = '9px system-ui, sans-serif';
                    ctx.fillText(Core.midiName(pitch), 3, y + this.noteH - 4);
                }
                if (pitch === this.state.previewPitch) {
                    ctx.fillStyle = accent;
                    ctx.fillRect(0, y + 0.5, KEY_W - 1, this.noteH - 1);
                }
            }

            const playhead = state.playhead || 0;
            const px = this.xOf(playhead);
            if (px >= KEY_W && px <= width) {
                ctx.strokeStyle = colors.accentWarm || '#ffb454';
                ctx.lineWidth = 1.5;
                ctx.beginPath();
                ctx.moveTo(px, 0);
                ctx.lineTo(px, height);
                ctx.stroke();
                ctx.fillStyle = colors.accentWarm || '#ffb454';
                ctx.beginPath();
                ctx.moveTo(px - 4, 0);
                ctx.lineTo(px + 4, 0);
                ctx.lineTo(px, 7);
                ctx.closePath();
                ctx.fill();
            }
            ctx.fillStyle = text;
            void bottom;
        }

        boxRect() {
            const drag = this.drag;
            const x = Math.min(drag.x, drag.curX);
            const y = Math.min(drag.y, drag.curY);
            return {x, y, w: Math.abs(drag.curX - drag.x), h: Math.abs(drag.curY - drag.y)};
        }

        renderVelocity() {
            const ctx = this.velCtx;
            const state = this.state;
            const width = this.width;
            const height = 84;
            const colors = state.colors || {};
            ctx.clearRect(0, 0, width, height);
            ctx.fillStyle = colors.velBg || '#101014';
            ctx.fillRect(0, 0, width, height);
            ctx.fillStyle = colors.dim || '#888';
            ctx.font = '10px system-ui, sans-serif';
            ctx.fillText('力度', 6, 14);

            const track = this.track;
            if (!track) return;
            const barW = Math.max(3, Math.min(10, this.ppb * 0.12));
            track.notes.forEach(note => {
                const x = this.noteRect(note).x;
                if (x < KEY_W || x > width) return;
                const h = 10 + note.vel * 64;
                const selected = this.isSelected(track.id, note.id);
                ctx.fillStyle = selected ? '#ffffff' : (track.color || '#4ea1ff');
                ctx.globalAlpha = selected ? 1 : 0.55;
                ctx.fillRect(x, height - h + 4, barW, h - 4);
                ctx.globalAlpha = 1;
            });
            ctx.strokeStyle = colors.line || '#2b2b36';
            ctx.beginPath();
            ctx.moveTo(KEY_W, 0.5);
            ctx.lineTo(width, 0.5);
            ctx.stroke();
        }


        pointerPos(event) {
            const rect = this.canvas.getBoundingClientRect();
            return {x: event.clientX - rect.left, y: event.clientY - rect.top};
        }

        bind() {
            const canvas = this.canvas;
            canvas.style.touchAction = 'none';
            canvas.addEventListener('contextmenu', event => event.preventDefault());
            this.velCanvas.style.touchAction = 'none';

            canvas.addEventListener('pointerdown', event => {
                if (event.button === 2) return;
                const pos = this.pointerPos(event);
                this.pointers.set(event.pointerId, pos);
                if (this.pointers.size === 2) {
                    const list = Array.from(this.pointers.values());
                    this.pinch = {
                        dist: Math.hypot(list[0].x - list[1].x, list[0].y - list[1].y),
                        dx: Math.max(8, Math.abs(list[0].x - list[1].x)),
                        dy: Math.max(8, Math.abs(list[0].y - list[1].y)),
                        zoom: this.state.zoom,
                        noteH: this.noteH,
                        focal: this.beatAt((list[0].x + list[1].x) / 2),
                        centerX: (list[0].x + list[1].x) / 2
                    };
                    this.drag = null;
                    return;
                }
                if (event.button === 1 || event.altKey) {
                    this.drag = {mode: 'pan', x: pos.x, y: pos.y, scrollBeat: this.state.scrollBeat, topPitch: this.topPitch};
                    canvas.setPointerCapture(event.pointerId);
                    return;
                }
                if (pos.y <= RULER_H) {
                    const raw = Math.max(0, this.beatAt(pos.x));
                    const snap = this.state.snapOn ? this.state.snap : 0.25;
                    const beat = Math.round(raw / snap) * snap;
                    if ((event.shiftKey || event.altKey) && this.onLoop) {
                        this.onLoop(event.shiftKey ? beat : null, event.altKey ? beat : null);
                        return;
                    }
                    this.onSeek(beat);
                    return;
                }
                if (pos.x < KEY_W) {
                    const pitch = clampPitch(this.pitchAt(pos.y));
                    this.state.previewPitch = pitch;
                    this.onAudition(this.track, pitch);
                    setTimeout(() => { this.state.previewPitch = null; this.render(); }, 180);
                    this.drag = {mode: 'keys', y: pos.y, topPitch: this.topPitch};
                    canvas.setPointerCapture(event.pointerId);
                    return;
                }

                const hit = this.hitTest(pos.x, pos.y);
                const tool = this.state.tool;
                if (tool === 'erase') {
                    if (hit) {
                        hit.track.notes = hit.track.notes.filter(n => n.id !== hit.note.id);
                        this.state.selection = this.state.selection.filter(s => s.noteId !== hit.note.id);
                        this.onChange();
                        this.onEdit();
                        this.render();
                    }
                    return;
                }
                if (tool === 'draw' && !hit) {
                    const beat = this.beatAt(pos.x);
                    const note = this.addNoteAt(beat, this.pitchAt(pos.y));
                    if (note) {
                        this.drag = {mode: 'resize', note, track: this.track, beat, startDur: note.dur, pointerId: event.pointerId};
                        canvas.setPointerCapture(event.pointerId);
                    }
                    return;
                }

                if (hit) {
                    if (event.shiftKey || event.ctrlKey) {
                        if (this.isSelected(hit.track.id, hit.note.id)) {
                            this.state.selection = this.state.selection.filter(s => s.noteId !== hit.note.id);
                        } else {
                            this.state.selection = this.state.selection.concat([{trackId: hit.track.id, noteId: hit.note.id}]);
                        }
                        this.onChange();
                        this.render();
                        return;
                    }
                    if (!this.isSelected(hit.track.id, hit.note.id)) {
                        this.state.selection = [{trackId: hit.track.id, noteId: hit.note.id}];
                        this.onChange();
                        this.render();
                    }
                    const handleRange = Math.min(10, Math.max(5, hit.nw * 0.2));
                    const bigEnough = hit.nw > 14;
                    const nearRight = bigEnough && Math.abs(pos.x - (hit.nx + hit.nw)) <= handleRange;
                    const nearLeft = bigEnough && Math.abs(pos.x - hit.nx) <= handleRange;
                    this.state.activeTrackId = hit.track.id;
                    if (!nearRight && !nearLeft && !event.shiftKey && !event.ctrlKey && this.onNoteMenu) {
                        const list = this.selectedNotes();
                        if (list.length && list[0].note) {
                            this.state.lastNoteDur = list[0].note.dur;
                            this.onNoteMenu(list.map(item => item.note), event.clientX, event.clientY);
                        }
                    }
                    if (nearLeft && !nearRight) {
                        this.drag = {
                            mode: 'resize-left', note: hit.note, track: hit.track,
                            startX: pos.x, startY: pos.y, startStart: hit.note.start, startDur: hit.note.dur, moved: false,
                            clientX: event.clientX, clientY: event.clientY,
                            originals: [{track: hit.track, note: hit.note, start: hit.note.start, dur: hit.note.dur}]
                        };
                    } else if (nearRight) {
                        this.drag = {
                            mode: 'resize', note: hit.note, track: hit.track, beat: this.beatAt(pos.x),
                            startX: pos.x, startY: pos.y, startDur: hit.note.dur, moved: false,
                            clientX: event.clientX, clientY: event.clientY,
                            originals: this.selectedNotes().map(item => ({track: item.track, note: item.note, dur: item.note.dur}))
                        };
                    } else {
                        this.drag = {
                            mode: 'move', x: pos.x, y: pos.y, moved: false, clientX: event.clientX, clientY: event.clientY,
                            beat: this.beatAt(pos.x), pitch: this.pitchAt(pos.y),
                            originals: this.selectedNotes().map(item => ({
                                track: item.track, note: item.note, start: item.note.start, pitch: item.note.pitch
                            }))
                        };
                    }
                    canvas.setPointerCapture(event.pointerId);
                    return;
                }

                const startX = pos.x;
                const startY = pos.y;
                this.drag = {
                    mode: 'pending', x: pos.x, y: pos.y, curX: pos.x, curY: pos.y,
                    add: event.shiftKey, moved: false, clientX: event.clientX, clientY: event.clientY, timer: null,
                    scrollBeat: this.state.scrollBeat, topPitch: this.topPitch
                };
                const pending = this.drag;
                pending.timer = setTimeout(() => {
                    if (this.drag !== pending || pending.moved) return;
                    pending.mode = 'box';
                    if (!pending.add) {
                        this.state.selection = [];
                        this.onChange();
                    }
                    this.render();
                }, 260);
                canvas.setPointerCapture(event.pointerId);
                this.render();
                void startX; void startY;
            });

            canvas.addEventListener('pointermove', event => {
                const pos = this.pointerPos(event);
                if (this.pointers.has(event.pointerId)) this.pointers.set(event.pointerId, pos);
                if (this.pinch && this.pointers.size >= 2) {
                    const list = Array.from(this.pointers.values());
                    const dx = Math.max(8, Math.abs(list[0].x - list[1].x));
                    const dy = Math.max(8, Math.abs(list[0].y - list[1].y));
                    const centerX = (list[0].x + list[1].x) / 2;
                    if (Math.abs(dx / this.pinch.dx - 1) > 0.02) {
                        const limits = this.zoomLimits();
                        this.state.zoom = Core.clamp(this.pinch.zoom * dx / this.pinch.dx, limits.min, limits.max);
                        this.state.scrollBeat = Math.max(0, this.pinch.focal - (centerX - KEY_W) / this.ppb);
                    }
                    if (Math.abs(dy / this.pinch.dy - 1) > 0.02) {
                        this.state.noteH = Core.clamp(this.pinch.noteH * dy / this.pinch.dy, MIN_NOTE_H, MAX_NOTE_H);
                    }
                    if (!this.pinchFrame) {
                        if (typeof requestAnimationFrame === 'function') {
                            this.pinchFrame = requestAnimationFrame(() => {
                                this.pinchFrame = null;
                                this.render();
                            });
                        } else {
                            this.render();
                        }
                    }
                    return;
                }
                const drag = this.drag;
                if (!drag) {
                    const hit = this.hitTest(pos.x, pos.y);
                    canvas.style.cursor = hit
                        ? (Math.abs(pos.x - (hit.nx + hit.nw)) < 7 ? 'ew-resize' : 'grab')
                        : 'default';
                    return;
                }
                if (drag.mode === 'keys') {
                    this.state.topPitch = Core.clamp(drag.topPitch + (pos.y - drag.y) / this.noteH, this.visiblePitches, 127);
                    this.render();
                    return;
                }
                if (drag.mode === 'pan') {
                    const scroll = Number.isFinite(drag.scrollBeat) ? drag.scrollBeat : this.state.scrollBeat;
                    const topPitch = Number.isFinite(drag.topPitch) ? drag.topPitch : this.topPitch;
                    this.state.scrollBeat = Math.max(0, scroll - (pos.x - drag.x) / this.ppb);
                    this.state.topPitch = Core.clamp(topPitch + (pos.y - drag.y) / this.noteH, this.visiblePitches, 127);
                    this.render();
                    return;
                }
                if (drag.mode === 'pending') {
                    if (!drag.moved && Math.hypot(pos.x - drag.x, pos.y - drag.y) > 30) {
                        drag.moved = true;
                        clearTimeout(drag.timer);
                        drag.timer = null;
                        drag.mode = 'pan';
                        drag.scrollBeat = this.state.scrollBeat;
                        drag.topPitch = this.topPitch;
                        drag.x = pos.x;
                        drag.y = pos.y;
                    }
                    if (drag.mode === 'pending') return;
                }
                if (drag.mode === 'box') {
                    drag.curX = pos.x;
                    drag.curY = pos.y;
                    this.applyBoxSelection();
                    this.render();
                    return;
                }
                if (drag.mode === 'move') {
                    if (!drag.moved) {
                        if (Math.abs(pos.x - drag.x) > 20 || Math.abs(pos.y - drag.y) > 20) drag.moved = true;
                        else return;
                    }
                    const snap = this.gridStep();
                    const rawDelta = this.beatAt(pos.x) - drag.beat;
                    const delta = Math.round(rawDelta / snap) * snap;
                    const pitchDelta = this.pitchAt(pos.y) - drag.pitch;
                    drag.originals.forEach(item => {
                        item.note.start = Math.max(0, item.start + delta);
                        item.note.pitch = clampPitch(item.pitch + pitchDelta);
                    });
                    this.onChange();
                    this.render();
                    return;
                }
                if (drag.mode === 'resize-left') {
                    if (!drag.moved && Math.hypot(pos.x - drag.startX, pos.y - drag.startY) > 6) drag.moved = true;
                    const snap = this.gridStep();
                    const start = Math.max(0, Math.round(this.beatAt(pos.x) / snap) * snap);
                    const maxStart = drag.startStart + drag.startDur - snap * 0.5;
                    const nextStart = Math.min(start, maxStart);
                    drag.originals.forEach(item => {
                        const delta = nextStart - drag.startStart;
                        item.note.start = Math.max(0, item.start + delta);
                        item.note.dur = Math.max(snap * 0.5, item.dur - delta);
                    });
                    this.onChange();
                    this.render();
                    return;
                }
                if (drag.mode === 'resize') {
                    if (!drag.moved && Math.hypot(pos.x - drag.startX, pos.y - drag.startY) > 6) drag.moved = true;
                    const snap = this.gridStep();
                    const end = Math.round(this.beatAt(pos.x) / snap) * snap;
                    if (drag.originals && drag.originals.length > 1) {
                        const ratio = Math.max(0.05, (end - drag.note.start) / Math.max(0.01, drag.startDur));
                        drag.originals.forEach(item => {
                            item.note.dur = Math.max(snap * 0.5, item.dur * ratio);
                        });
                    } else {
                        drag.note.dur = Math.max(snap * 0.5, end - drag.note.start);
                    }
                    this.onChange();
                    this.render();
                    return;
                }
            });

            const finish = event => {
                if (event && event.pointerId != null) {
                    this.pointers.delete(event.pointerId);
                    if (this.pointers.size < 2) this.pinch = null;
                }
                if (this.pinchFrame && typeof cancelAnimationFrame === 'function') {
                    cancelAnimationFrame(this.pinchFrame);
                    this.pinchFrame = null;
                }
                if (!this.drag) {
                    if (this.pointers.size < 2) this.render();
                    return;
                }
                const drag = this.drag;
                this.drag = null;
                if (drag.timer) clearTimeout(drag.timer);
                if (drag.mode === 'keys') { this.render(); return; }
                if (drag.mode === 'pending') {
                    const beat = Math.round(this.beatAt(drag.x) / (this.state.snap || 0.25)) * (this.state.snap || 0.25);
                    const dur = Math.max(0.0625, this.state.lastNoteDur || 0.25);
                    this.addNoteAt(beat, this.pitchAt(drag.y), dur);
                    this.render();
                    return;
                }
                if (drag.mode === 'box') {
                    if (this.state.selection.length && this.onSelectionMenu) {
                        this.onSelectionMenu(this.selectedNotes().map(item => item.note), event ? event.clientX : 0, event ? event.clientY : 0);
                    }
                    this.render();
                    return;
                }
                if (drag.mode === 'move') {
                    if (drag.moved) this.onEdit();
                    this.render();
                    return;
                }
                if (drag.mode === 'resize-left') {
                    if (drag.moved) this.onEdit();
                    else if (this.onNoteMenu) {
                        const list = this.selectedNotes();
                        if (list.length && list[0].note) {
                            this.state.lastNoteDur = list[0].note.dur;
                            this.onNoteMenu(list.map(item => item.note), drag.clientX || 0, drag.clientY || 0);
                        }
                    }
                    return;
                }
                if (drag.mode === 'resize') {
                    if (drag.moved) this.onEdit();
                    else if (this.onNoteMenu) {
                        const list = this.selectedNotes();
                        if (list.length && list[0].note) {
                            this.state.lastNoteDur = list[0].note.dur;
                            this.onNoteMenu(list.map(item => item.note), drag.clientX || 0, drag.clientY || 0);
                        }
                    }
                }
            };
            canvas.addEventListener('pointerup', finish);
            canvas.addEventListener('pointercancel', finish);

            canvas.addEventListener('wheel', event => {
                event.preventDefault();
                if (event.ctrlKey || event.metaKey) {
                    const pos = this.pointerPos(event);
                    const anchorBeat = this.beatAt(pos.x);
                    const factor = event.deltaY > 0 ? 1 / 1.12 : 1.12;
                    const limits = this.zoomLimits();
                    this.state.zoom = Core.clamp(this.state.zoom * factor, limits.min, limits.max);
                    this.state.scrollBeat = Math.max(0, anchorBeat - (pos.x - KEY_W) / this.ppb);
                } else if (event.shiftKey) {
                    this.state.scrollBeat = Math.max(0, this.state.scrollBeat + event.deltaY / this.ppb);
                } else {
                    this.state.topPitch = Core.clamp(this.topPitch + Math.sign(event.deltaY) * 2, 12, 127);
                }
                this.render();
            }, {passive: false});

            let velDrag = null;
            const velPos = event => {
                const rect = this.velCanvas.getBoundingClientRect();
                return {x: event.clientX - rect.left, y: event.clientY - rect.top};
            };
            const applyVel = (event) => {
                if (!velDrag) return;
                const pos = velPos(event);
                const h = this.velCanvas.clientHeight || 84;
                const value = Core.clamp(1 - (pos.y - 8) / Math.max(20, h - 16), 0.05, 1);
                velDrag.notes.forEach(note => { note.vel = value; });
                this.onChange();
                this.renderVelocity();
            };
            this.velCanvas.addEventListener('pointerdown', event => {
                const pos = velPos(event);
                const beat = this.beatAt(pos.x);
                const tolerance = Math.max(0.08, 18 / this.ppb);
                const track = this.track;
                if (!track) return;
                const hits = track.notes.filter(note => Math.abs(note.start - beat) < tolerance);
                const selected = this.selectedNotes().filter(item => item.track && item.track.id === track.id).map(item => item.note);
                if (!hits.length && !selected.length) return;
                const selectedHits = hits.filter(n => this.isSelected(track.id, n.id));
                velDrag = {notes: selectedHits.length ? selectedHits : (hits.length ? hits : selected)};
                this.velCanvas.setPointerCapture(event.pointerId);
                applyVel(event);
            });
            this.velCanvas.addEventListener('pointermove', applyVel);
            this.velCanvas.addEventListener('pointerup', () => {
                if (velDrag) this.onEdit();
                velDrag = null;
            });
        }

        applyBoxSelection() {
            const drag = this.drag;
            if (!drag) return;
            const clipRange = this.clipRange();
            const box = this.boxRect();
            const found = [];
            this.project.tracks.forEach(track => {
                if (track.id !== this.state.activeTrackId && !drag.add) return;
                track.notes.forEach(note => {
                    if (clipRange && (note.start < clipRange.start - 1e-6 || note.start >= clipRange.end - 1e-6)) return;
                    const rect = this.noteRect(note);
                    const x = rect.x;
                    const w = Math.max(3, rect.w);
                    const y = this.yOf(note.pitch);
                    if (x + w >= box.x && x <= box.x + box.w && y + this.noteH >= box.y && y <= box.y + box.h) {
                        found.push({trackId: track.id, noteId: note.id});
                    }
                });
            });
            this.state.selection = drag.add ? this.state.selection.concat(found) : found;
            this.onChange();
        }


        handleKey(event) {
            const state = this.state;
            const step = state.snapOn ? state.snap : 0.125;
            const list = this.selectedNotes();
            if (event.key === 'Delete' || event.key === 'Backspace') {
                this.deleteSelection();
                return true;
            }
            if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
                this.selectAll();
                return true;
            }
            if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'c') {
                state.clipboard = list.map(item => ({trackId: item.track.id, pitch: item.note.pitch, start: item.note.start, dur: item.note.dur, vel: item.note.vel}));
                return true;
            }
            if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'v') {
                const clip = state.clipboard || [];
                if (!clip.length) return true;
                const anchor = Math.min.apply(null, clip.map(c => c.start));
                const track = this.track;
                if (!track) return true;
                const created = clip.map(c => Model.addNote(track, c.pitch, c.start - anchor + (state.playhead || 0), c.dur, c.vel));
                state.selection = created.map(n => ({trackId: track.id, noteId: n.id}));
                this.onEdit();
                this.onChange();
                this.render();
                return true;
            }
            if (event.key === 'Escape') {
                this.setSelection([]);
                return true;
            }
            if (event.key === 'ArrowLeft' || event.key === 'ArrowRight' || event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                if (!list.length) return false;
                const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
                const dy = event.key === 'ArrowUp' ? 1 : event.key === 'ArrowDown' ? -1 : 0;
                list.forEach(item => {
                    item.note.start = Math.max(0, item.note.start + dx);
                    item.note.pitch = clampPitch(item.note.pitch + dy);
                });
                this.onEdit();
                this.render();
                return true;
            }
            if (event.key.toLowerCase() === 'q' && !event.ctrlKey && !event.metaKey) {
                if (!list.length) return true;
                Model.quantizeNotes(list.map(i => i.note), state.snap || 0.25, 1);
                this.onEdit();
                this.onChange();
                this.render();
                return true;
            }
            return false;
        }

        scrollToPlayhead() {
            const head = this.state.playhead || 0;
            const visible = (this.width - KEY_W) / this.ppb;
            if (head < this.state.scrollBeat || head > this.state.scrollBeat + visible * 0.9) {
                this.state.scrollBeat = Math.max(0, head - visible * 0.25);
            }
        }
    }

    return {Roll, KEY_W, RULER_H};
})();


/* GMW · 编曲视图（移动端风格播放列表）：轨道泳道、片段块、缩放、拖动 */
const Arrange = (() => {
    const RULER_H = 26;
    const ROW_H = 54;
    const GAP = 0.75;          // 两个音之间超过这个空隙就算新片段

    const roundRectPath = (ctx, x, y, w, h, radius) => {
        const r = Math.max(0, Math.min(radius, w / 2, h / 2));
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.lineTo(x + w - r, y);
        ctx.quadraticCurveTo(x + w, y, x + w, y + r);
        ctx.lineTo(x + w, y + h - r);
        ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
        ctx.lineTo(x + r, y + h);
        ctx.quadraticCurveTo(x, y + h, x, y + h - r);
        ctx.lineTo(x, y + r);
        ctx.quadraticCurveTo(x, y, x + r, y);
        ctx.closePath();
    };

    const ensureClip = (track, start, end) => {
        const notes = track.notes.filter(note => note.start >= start - 1e-6 && note.start < end - 1e-6);
        const existing = notes.filter(note => note.clipId)[0];
        const id = existing ? existing.clipId : Core.uid('clip');
        notes.forEach(note => { if (!note.clipId) note.clipId = id; });
        return id;
    };

    const groupClips = track => {
        const notes = track.notes.slice().sort((a, b) => a.start - b.start);
        const cuts = (track.clipCuts || []).slice().sort((a, b) => a - b);
        const clips = [];
        const byId = new Map();

        notes.forEach(note => {
            if (note.clipId) {
                let clip = byId.get(note.clipId);
                if (!clip) {
                    clip = {trackId: track.id, id: note.clipId, start: note.start, end: note.start + note.dur, notes: [], explicit: true};
                    byId.set(note.clipId, clip);
                    clips.push(clip);
                }
                clip.notes.push(note);
                clip.start = Math.min(clip.start, note.start);
                clip.end = Math.max(clip.end, note.start + note.dur);
            }
        });

        const loose = notes.filter(note => !note.clipId);
        let current = null;
        loose.forEach(note => {
            const crossedCut = current && cuts.some(cut => cut > current.start + 1e-6 && cut <= note.start + 1e-6);
            if (!current || note.start > current.end + GAP || crossedCut) {
                current = {trackId: track.id, start: note.start, end: note.start + note.dur, notes: [note]};
                clips.push(current);
            } else {
                current.notes.push(note);
                current.end = Math.max(current.end, note.start + note.dur);
            }
        });

        (track.clipRegions || []).forEach(region => {
            const same = clips.filter(clip => clip.id && clip.id === region.id)[0];
            if (same) {
                same.start = Math.min(same.start, region.start);
                same.end = Math.max(same.end, region.end);
                same.region = false;
                return;
            }
            const overlapping = clips.filter(clip => !clip.explicit && clip.start < region.end - 1e-6 && clip.end > region.start + 1e-6);
            if (!overlapping.length) {
                clips.push({trackId: track.id, id: region.id, start: region.start, end: region.end, notes: [], region: true});
            } else {
                overlapping.forEach(clip => {
                    clip.start = Math.min(clip.start, region.start);
                    clip.end = Math.max(clip.end, region.end);
                });
            }
        });

        clips.sort((a, b) => a.start - b.start);
        return clips.map(clip => ({
            trackId: clip.trackId,
            id: clip.id || null,
            region: !!clip.region,
            explicit: !!clip.explicit,
            start: Math.max(0, Math.floor(clip.start * 4) / 4),
            end: Math.ceil(clip.end * 4) / 4,
            notes: clip.notes
        }));
    };

    class View {
        constructor(options) {
            const opts = options || {};
            this.canvas = opts.canvas;
            this.ctx = this.canvas.getContext('2d');
            this.state = opts.state;
            this.onSelectTrack = opts.onSelectTrack || (() => {});
            this.onSelectMaster = opts.onSelectMaster || (() => {});
            this.onOpenTrack = opts.onOpenTrack || (() => {});
            this.onClipMenu = opts.onClipMenu || null;
            this.lastTap = null;
            this.onSeek = opts.onSeek || (() => {});
            this.onRuler = opts.onRuler || opts.onSeek || (() => {});
            this.onEdit = opts.onEdit || (() => {});
            this.onChange = opts.onChange || (() => {});
            this.onLoop = opts.onLoop || null;
            this.onScroll = opts.onScroll || null;
            this.onRowZoom = opts.onRowZoom || null;
            this.onTimeSelect = opts.onTimeSelect || null;
            this.onTimeClear = opts.onTimeClear || null;
            this.onTimeMenu = opts.onTimeMenu || null;
            this.onTimePaste = opts.onTimePaste || null;
            this.onTimeLongPress = opts.onTimeLongPress || null;
            this.onMultiMenu = opts.onMultiMenu || null;
            this.onEmptyLongPress = opts.onEmptyLongPress || null;
            this.onEmptyTap = opts.onEmptyTap || null;
            this.onAutomationAddPoint = opts.onAutomationAddPoint || null;
            this.onAutomationAddClip = opts.onAutomationAddClip || null;
            this.onAutomationPointMenu = opts.onAutomationPointMenu || null;
            this.onVolumeClipMenu = opts.onVolumeClipMenu || null;
            this.onClipShift = opts.onClipShift || null;
            this.isPlaying = opts.isPlaying || null;
            this.onPause = opts.onPause || null;
            this.pointers = new Map();
            this.drag = null;
            this.dirty = true;
            this.bind();
            this.resize();
        }

        get project() { return this.state.project; }

        get width() { return this.canvas.width / (this.dpr || 1); }

        get height() { return this.canvas.height / (this.dpr || 1); }

        get ppb() { return 28 * (this.state.aZoom || 1); }

        get rowScroll() { return this.state.aScrollY || 0; }

        get rowH() { return Core.clamp(this.state.rowH || 54, 32, 110); }

        get rowsVisible() { return Math.max(1, Math.floor((this.height - RULER_H) / this.rowH)); }

        get rowCount() {
            return 1 + this.project.tracks.reduce((sum, track) => sum + 1 + ((track.automation || []).length - Model.inlineVolumeAutos(track).length), 0);
        }

        xOf(beat) { return (beat - this.state.aScrollBeat) * this.ppb; }

        beatAt(x) { return this.state.aScrollBeat + x / this.ppb; }

        rowOf(trackIndex) { return RULER_H + trackIndex * this.rowH - this.rowScroll; }

        automationAt(y) {
            const slot = this.slotAt(y);
            if (slot < 1) return null;
            let row = 1;
            for (let i = 0; i < this.project.tracks.length; i += 1) {
                if (slot === row) return null;
                row += 1;
                const autos = (this.project.tracks[i].automation || []).filter(auto => !Model.inlineVolumeAutos(this.project.tracks[i]).some(item => item.id === auto.id));
                for (let j = 0; j < autos.length; j += 1) {
                    if (slot === row) return {track: this.project.tracks[i], auto: autos[j], rowTop: this.rowOf(row), row};
                    row += 1;
                }
            }
            return null;
        }

        autoValueAtY(auto, top, y) {
            const spec = Model.automationSpec(auto);
            const ratio = 1 - (y - (top + 6)) / Math.max(1, this.rowH - 12);
            return Core.clamp(spec.min + Core.clamp(ratio, 0, 1) * (spec.max - spec.min), spec.min, spec.max);
        }

        autoYOf(auto, top, value) {
            const spec = Model.automationSpec(auto);
            const ratio = (value - spec.min) / Math.max(1e-6, spec.max - spec.min);
            return top + 6 + (1 - Core.clamp(ratio, 0, 1)) * Math.max(1, this.rowH - 12);
        }

        topForValue(auto, top, value) {
            const spec = Model.automationSpec(auto);
            return top + 6 + (1 - Core.clamp((value - spec.min) / Math.max(1e-6, spec.max - spec.min), 0, 1)) * Math.max(1, this.rowH - 14);
        }

        drawAutomationLine(auto, top, start, end, lineWidth) {
            const ctx = this.ctx;
            const points = (auto.points || []).slice().sort((a, b) => a.beat - b.beat);
            const spec = Model.automationSpec(auto);
            ctx.beginPath();
            let started = false;
            if (points.length) {
                const step = Math.max(0.0625, (end - start) / 200);
                for (let beat = start; beat <= end + 1e-6; beat += step) {
                    const value = Model.automationValueAt(auto, beat);
                    if (value == null) continue;
                    const x = this.xOf(beat);
                    const y = this.autoYOf(auto, top, value);
                    if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
                }
            } else {
                const y = this.autoYOf(auto, top, spec.def);
                ctx.moveTo(this.xOf(start), y);
                ctx.lineTo(this.xOf(end), y);
                started = true;
            }
            if (!started) return;
            ctx.strokeStyle = 'rgba(0,0,0,0.42)';
            ctx.globalAlpha = 1;
            ctx.lineWidth = lineWidth || 1.2;
            ctx.stroke();
            ctx.lineWidth = 1;
        }

        drawAutomationClip(track, auto, clip, top, kind, label) {
            const ctx = this.ctx;
            const colors = this.state.colors || Widgets.DARK;
            const x = this.xOf(clip.start);
            const w = Math.max(8, (clip.end - clip.start) * this.ppb);
            if (x > this.width || x + w < 0) return;
            const y = top + 4;
            const h = this.rowH - 9;
            roundRectPath(ctx, x, y, w, h, Math.min(6, w / 4));
            ctx.fillStyle = track.color || colors.accent;
            ctx.globalAlpha = track.mute ? 0.35 : 1;
            ctx.fill();
            ctx.globalAlpha = 1;
            if (w > 30) {
                ctx.globalAlpha = 0.95;
                ctx.fillStyle = 'rgba(0,0,0,0.62)';
                ctx.font = '10px system-ui, sans-serif';
                ctx.save();
                ctx.beginPath();
                ctx.rect(x + 4, y + 1, w - 8, 12);
                ctx.clip();
                ctx.fillText(label, x + 4, y + 11);
                ctx.restore();
            }
            const sel = this.state.clipSel;
            const selected = sel && sel.clipId === clip.id && (kind === 'volume' ? sel.kind === 'volume' : sel.autoId === auto.id);
            if (selected) {
                ctx.globalAlpha = 1;
                ctx.strokeStyle = '#ffffff';
                ctx.lineWidth = 2;
                ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);
                ctx.fillStyle = 'rgba(255,255,255,0.9)';
                ctx.fillRect(x + w - 4, y + 3, 3, h - 6);
                const cy = y + h / 2;
                [x, x + w + 12].forEach(hx => {
                    ctx.beginPath();
                    ctx.arc(hx, cy, 9, 0, Math.PI * 2);
                    ctx.fillStyle = '#23282f';
                    ctx.fill();
                    ctx.strokeStyle = '#ffffff';
                    ctx.lineWidth = 1.5;
                    ctx.stroke();
                });
            }
            this.drawAutomationLine(auto, top, clip.start, clip.end, kind === 'volume' ? 1.2 : 1.5);
        }

        automationPointAt(auto, x, y, top) {
            let best = null;
            let bestDist = 14;
            (auto.points || []).forEach(point => {
                const px = this.xOf(point.beat);
                const py = this.autoYOf(auto, top, point.value);
                const dist = Math.hypot(px - x, py - y);
                if (dist < bestDist) { bestDist = dist; best = point; }
            });
            return best;
        }

        resolveClipStart(others, start, length, direction) {
            let resolved = start;
            let dir = direction >= 0 ? 1 : -1;
            for (let i = 0; i < 160; i += 1) {
                const hits = others.filter(clip => resolved < clip.end - 1e-6 && resolved + length > clip.start + 1e-6);
                if (!hits.length) return resolved;
                if (dir >= 0) {
                    resolved = Math.max.apply(null, hits.map(clip => clip.end));
                } else {
                    resolved = Math.min.apply(null, hits.map(clip => clip.start)) - length;
                    if (resolved < 0) {
                        dir = 1;
                        resolved = Math.max.apply(null, hits.map(clip => clip.end));
                    }
                }
            }
            return resolved;
        }

        resolveMovedClipOverlap(drag, targetId) {
            const target = this.project.tracks.filter(track => track.id === targetId)[0];
            if (!target || !drag || !drag.clip) return 0;
            const clip = drag.clip;
            const currentNotes = new Set(clip.notes || []);
            const audioTarget = Model.trackType(target) === 'audio';
            const others = audioTarget
                ? (target.audio || []).filter(item => item !== clip).map(item => ({start: item.start, end: item.start + item.dur}))
                : groupClips(target).filter(other => {
                    if (other.id && clip.id && other.id === clip.id) return false;
                    if (currentNotes.size && other.notes.some(note => currentNotes.has(note))) return false;
                    return true;
                });
            let start, length, apply;
            if (Model.trackType(target) === 'audio') {
                start = clip.start;
                length = clip.dur;
                apply = shift => { clip.start += shift; };
            } else if (clip.region) {
                const region = (target.clipRegions || []).filter(item => item.id === clip.id)[0];
                if (!region) return 0;
                start = region.start;
                length = region.end - region.start;
                apply = shift => { region.start += shift; region.end += shift; };
            } else {
                const notes = (clip.notes || []).filter(note => target.notes.indexOf(note) >= 0);
                if (!notes.length) return 0;
                start = Math.min.apply(null, notes.map(note => note.start));
                const end = Math.max.apply(null, notes.map(note => note.start + note.dur));
                length = end - start;
                apply = shift => { notes.forEach(note => { note.start += shift; }); };
            }
            const direction = drag.previewDelta != null ? drag.previewDelta : (clip.start - (drag.originStart == null ? clip.start : drag.originStart));
            const resolved = this.resolveClipStart(others, start, length, direction);
            const shift = resolved - start;
            if (Math.abs(shift) < 1e-6) return 0;
            apply(shift);
            if (this.onClipShift) this.onClipShift('乐段重叠，已移动到旁边的空位');
            return shift;
        }

        clipPointSnapshots(auto, clip) {
            return (auto.points || [])
                .filter(point => point.beat >= clip.start - 1e-6 && point.beat <= clip.end + 1e-6)
                .map(point => ({point, beat: point.beat}));
        }

        moveClipPoints(drag, start) {
            const delta = start - drag.originStart;
            (drag.pointOriginals || []).forEach(item => { item.point.beat = item.beat + delta; });
        }

        volumeFits(auto, start, duration, exclude) {
            const end = start + duration;
            return !((auto.clips || []).some(clip => clip !== exclude && start < clip.end - 1e-6 && end > clip.start + 1e-6));
        }

        volumeClipAt(x, y) {
            const index = this.trackIndexAt(y);
            if (index < 0) return null;
            const track = this.project.tracks[index];
            if (!track) return null;
            const top = this.rowOf(this.trackRow(index));
            if (y < top + 3 || y > top + this.rowH - 3) return null;
            let hit = null;
            Model.inlineVolumeAutos(track).forEach(auto => {
                (auto.clips || []).forEach(clip => {
                    const left = this.xOf(clip.start);
                    const right = this.xOf(clip.end);
                    if (x >= left - 4 && x <= right + 4) hit = {track, auto, clip, top, index};
                });
            });
            return hit;
        }

        trackRow(index) {
            let row = 1;
            for (let i = 0; i < index; i += 1) row += 1 + ((this.project.tracks[i].automation || []).length - Model.inlineVolumeAutos(this.project.tracks[i]).length);
            return row;
        }

        slotAt(y) {
            return Math.floor((y - RULER_H + this.rowScroll) / this.rowH);
        }

        trackIndexAt(y) {
            const slot = this.slotAt(y);
            if (slot < 1) return -1;
            for (let i = 0; i < this.project.tracks.length; i += 1) {
                const row = this.trackRow(i);
                if (slot === row) return i;
                if (slot < row) return -1;
            }
            return -1;
        }

        resize() {
            const rect = this.canvas.parentElement.getBoundingClientRect();
            const width = Math.max(300, Math.floor(rect.width));
            const height = Math.max(160, Math.floor(rect.height));
            this.dpr = Math.min(2, window.devicePixelRatio || 1);
            this.canvas.width = Math.floor(width * this.dpr);
            this.canvas.height = Math.floor(height * this.dpr);
            this.canvas.style.width = width + 'px';
            this.canvas.style.height = height + 'px';
            this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
            this.render();
        }

        allClips() {
            const list = [];
            this.project.tracks.forEach((track, index) => {
                groupClips(track).forEach(clip => {
                    list.push(Object.assign({track, index}, clip));
                });
            });
            return list;
        }

        rebuildLoop(track, baseStart, baseEnd, newStart, newEnd) {
            const length = baseEnd - baseStart;
            if (length <= 0.05) return;
            ensureClip(track, baseStart, baseEnd);
            const source = track.notes
                .filter(note => note.start >= baseStart - 1e-6 && note.start < baseEnd - 1e-6)
                .map(note => ({pitch: note.pitch, offset: note.start - baseStart, dur: note.dur, vel: note.vel, clipId: note.clipId}));
            if (!source.length) return;
            const loops = track.clipLoops || (track.clipLoops = []);
            let record = loops.filter(item => Math.abs(item.baseStart - baseStart) < 1e-3)[0];
            if (!record) {
                record = {id: Core.uid('loop'), start: baseStart, baseStart, baseEnd, end: baseEnd};
                loops.push(record);
            }
            if (!record.id) record.id = Core.uid('loop');
            if (Math.abs(newStart - record.start) < 1e-6 && Math.abs(newEnd - record.end) < 1e-6) return;

            track.notes = track.notes.filter(note => note.gen !== record.id);

            for (let block = baseEnd; block < newEnd - 1e-6; block += length) {
                source.forEach(item => {
                    const start = block + item.offset;
                    if (start < newEnd - 1e-6) {
                        track.notes.push({id: Core.uid(), gen: record.id, clipId: item.clipId, pitch: item.pitch, start, dur: item.dur, vel: item.vel});
                    }
                });
            }
            for (let block = baseStart - length; block + length > newStart - 1e-6; block -= length) {
                source.forEach(item => {
                    const start = block + item.offset;
                    if (start >= newStart - 1e-6) {
                        track.notes.push({id: Core.uid(), gen: record.id, clipId: item.clipId, pitch: item.pitch, start, dur: item.dur, vel: item.vel});
                    }
                });
            }
            track.notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
            if (record) {
                record.start = newStart;
                record.end = newEnd;
            } else {
                loops.push({start: newStart, baseStart, baseEnd, end: newEnd});
            }
            this.onChange();
        }

        clipsInRect(rect) {
            const left = Math.min(rect.x0, rect.x1);
            const right = Math.max(rect.x0, rect.x1);
            const top = Math.min(rect.y0, rect.y1);
            const bottom = Math.max(rect.y0, rect.y1);
            const fromBeat = this.beatAt(left);
            const toBeat = this.beatAt(right);
            const found = [];
            this.project.tracks.forEach((track, index) => {
                const rowTop = this.rowOf(this.trackRow(index));
                const rowBottom = rowTop + this.rowH;
                if (rowBottom < top || rowTop > bottom) return;
                groupClips(track).forEach(clip => {
                    if (clip.end < fromBeat || clip.start > toBeat) return;
                    found.push({track, kind: 'notes', clip});
                });
                (track.audio || []).forEach(clip => {
                    if (clip.start + clip.dur < fromBeat || clip.start > toBeat) return;
                    found.push({track, kind: 'audio', clip});
                });
            });
            return found;
        }

        stretchRegion(track, clip, start, end) {
            const region = (track.clipRegions || []).filter(item => item.id === clip.id)[0];
            if (!region) return;
            region.start = Math.max(0, start);
            region.end = Math.max(region.start + 0.25, end);
        }

        moveClipToTrack(drag, targetId) {
            const target = this.project.tracks.filter(track => track.id === targetId)[0];
            const source = drag.track;
            const clip = drag.clip;
            if (!target || !source || !clip) return;
            const notes = clip.notes.slice();
            if (clip.region) {
                const region = (source.clipRegions || []).filter(item => item.id === clip.id)[0];
                if (region) {
                    source.clipRegions = source.clipRegions.filter(item => item.id !== region.id);
                    if (!Array.isArray(target.clipRegions)) target.clipRegions = [];
                    target.clipRegions.push(region);
                }
            }
            const set = new Set(notes);
            source.notes = source.notes.filter(note => !set.has(note));
            target.notes = target.notes.concat(notes);
            target.notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
            this.state.activeTrackId = target.id;
            this.state.clipSel = {trackId: target.id, start: clip.start, end: clip.end, kind: 'notes'};
            this.state.clipReady = {trackId: target.id, start: clip.start, end: clip.end};
        }

        freeStart(track, wanted, length, exclude) {
            const step = 0.25;
            const target = Math.max(0, Math.round(wanted / step) * step);
            const clips = groupClips(track).filter(clip => clip !== exclude);
            const bpb = this.project.beatsPerBar || 4;
            const overlaps = start => clips.some(clip => start < clip.end - 1e-6 && start + length > clip.start + 1e-6);
            if (!overlaps(target)) return target;
            for (let i = 1; i < 128; i += 1) {
                const forward = target + i * bpb;
                if (!overlaps(forward)) return forward;
                const backward = target - i * bpb;
                if (backward >= 0 && !overlaps(backward)) return backward;
            }
            return target + bpb * 128;
        }

        ensureClipId(track, clip) {
            if (!clip) return null;
            if (clip.id) return clip.id;
            const id = Core.uid('clip');
            clip.notes.forEach(note => { note.clipId = id; });
            clip.id = id;
            clip.explicit = true;
            return id;
        }

        clipAt(x, y) {
            const index = this.trackIndexAt(y);
            if (index < 0) return null;
            const track = this.project.tracks[index];
            const rowTop = this.rowOf(this.trackRow(index));
            if (y < rowTop + 3 || y > rowTop + this.rowH - 3) return null;
            const pad = 30;
            let best = null;
            let bestDistance = Infinity;
            const consider = (clip, kind, from, to) => {
                const left = this.xOf(from) - pad;
                const right = this.xOf(to) + pad;
                if (x < left || x > right) return;
                const center = (left + right) / 2;
                const distance = Math.abs(x - center) / Math.max(1, right - left);
                if (distance < bestDistance) {
                    bestDistance = distance;
                    best = {track, index, clip, kind};
                }
            };
            (track.audio || []).forEach(clip => consider(clip, 'audio', clip.start, clip.start + clip.dur));
            groupClips(track).forEach(clip => consider(clip, 'notes', clip.start, clip.end));
            return best;
        }

        render() {
            const ctx = this.ctx;
            const state = this.state;
            const colors = state.colors || Widgets.DARK;
            const width = this.width;
            const height = this.height;
            const project = this.project;
            ctx.clearRect(0, 0, width, height);
            ctx.fillStyle = colors.panel;
            ctx.fillRect(0, 0, width, height);
            if (!project) return;

            const bpb = project.beatsPerBar;
            const firstBeat = Math.floor(this.beatAt(0));
            const lastBeat = Math.ceil(this.beatAt(width));

            const masterTop = this.rowOf(0);
            if (masterTop < height && masterTop + this.rowH > RULER_H) {
                ctx.fillStyle = colors.blackRow;
                ctx.fillRect(0, masterTop, width, this.rowH);
                ctx.strokeStyle = colors.line;
                ctx.beginPath();
                ctx.moveTo(0, masterTop + this.rowH + 0.5);
                ctx.lineTo(width, masterTop + this.rowH + 0.5);
                ctx.stroke();
                if (state.masterSelected) {
                    ctx.fillStyle = colors.accent;
                    ctx.globalAlpha = 0.08;
                    ctx.fillRect(0, masterTop, width, this.rowH);
                    ctx.globalAlpha = 1;
                    ctx.fillStyle = colors.accent;
                    ctx.fillRect(0, masterTop, 3, this.rowH);
                }
                ctx.fillStyle = colors.dim;
                ctx.font = '10px system-ui, sans-serif';
                ctx.globalAlpha = 0.5;
                ctx.fillText('MASTER', 12, masterTop + this.rowH / 2 + 3);
                ctx.globalAlpha = 1;
            }

            project.tracks.forEach((track, index) => {
                const top = this.rowOf(this.trackRow(index));
                if (top > height || top + this.rowH < RULER_H) return;
                if (track.id === state.activeTrackId && !state.masterSelected && !state.autoEdit) {
                    ctx.fillStyle = track.color;
                    ctx.globalAlpha = 0.07;
                    ctx.fillRect(0, top, width, this.rowH);
                    ctx.globalAlpha = 1;
                }
                if (top > height || top + this.rowH < RULER_H) return;
                const active = track.id === state.activeTrackId && !state.masterSelected && !state.autoEdit;
                ctx.fillStyle = active ? (colors.rowActive || colors.row) : (index % 2 ? colors.row : colors.blackRow);
                ctx.fillRect(0, top, width, this.rowH);
                ctx.fillStyle = track.color;
                ctx.globalAlpha = active ? 0.9 : 0.45;
                ctx.fillRect(0, top, 3, this.rowH);
                ctx.globalAlpha = 1;
                ctx.strokeStyle = colors.line;
                ctx.beginPath();
                ctx.moveTo(0, top + this.rowH + 0.5);
                ctx.lineTo(width, top + this.rowH + 0.5);
                ctx.stroke();
            });

            project.tracks.forEach((track, index) => {
                (track.automation || []).filter(auto => !Model.inlineVolumeAutos(track).some(item => item.id === auto.id)).forEach((auto, autoIndex) => {
                    const top = this.rowOf(this.trackRow(index) + 1 + autoIndex);
                    if (top > height || top + this.rowH < RULER_H) return;
                    const autoActive = state.autoEdit && state.autoTrackId === track.id && state.autoEdit.id === auto.id;
                    if (autoActive) {
                        ctx.fillStyle = track.color;
                        ctx.globalAlpha = 0.07;
                        ctx.fillRect(0, top, width, this.rowH);
                        ctx.globalAlpha = 1;
                    }
                    ctx.fillStyle = autoActive ? (colors.rowActive || colors.row) : colors.row;
                    ctx.fillRect(0, top, width, this.rowH);
                    ctx.fillStyle = track.color || colors.accent;
                    ctx.globalAlpha = autoActive ? 0.9 : 0.45;
                    ctx.fillRect(0, top, 3, this.rowH);
                    ctx.globalAlpha = 1;
                    ctx.strokeStyle = colors.line;
                    ctx.beginPath(); ctx.moveTo(0, top + this.rowH + 0.5); ctx.lineTo(width, top + this.rowH + 0.5); ctx.stroke();
                });
            });

            ctx.strokeStyle = colors.gridFaint;
            ctx.beginPath();
            for (let beat = firstBeat; beat <= lastBeat; beat += 1) {
                const x = Math.floor(this.xOf(beat)) + 0.5;
                ctx.moveTo(x, RULER_H);
                ctx.lineTo(x, height);
            }
            ctx.stroke();
            ctx.strokeStyle = colors.bar;
            ctx.beginPath();
            for (let bar = Math.ceil(firstBeat / bpb) * bpb; bar <= lastBeat; bar += bpb) {
                const x = Math.floor(this.xOf(bar)) + 0.5;
                ctx.moveTo(x, RULER_H);
                ctx.lineTo(x, height);
            }
            ctx.stroke();

            project.tracks.forEach((track, index) => {
                const top = this.rowOf(this.trackRow(index));
                if (top > height || top + this.rowH < RULER_H) return;
                Model.inlineVolumeAutos(track).forEach(auto => {
                    (auto.clips || []).forEach(clip => {
                        this.drawAutomationClip(track, auto, clip, top, 'volume', (track.name || '') + ' · 音量');
                    });
                });
            });

            project.tracks.forEach((track, index) => {
                (track.automation || []).filter(auto => !Model.inlineVolumeAutos(track).some(item => item.id === auto.id)).forEach((auto, autoIndex) => {
                    const top = this.rowOf(this.trackRow(index) + 1 + autoIndex);
                    if (top > height || top + this.rowH < RULER_H) return;
                    const color = track.color || colors.accent;
                    const clips = auto.clips || [];
                    clips.forEach(clip => {
                        const label = (track.name || '') + ' · ' + (auto.name || auto.target || '自动化');
                        this.drawAutomationClip(track, auto, clip, top, 'automation', label);
                    });
                    const points = (auto.points || []).slice().sort((a, b) => a.beat - b.beat);
                    if (!clips.length) this.drawAutomationLine(auto, top, 0, Model.totalBeats(project), 1.5);
                    points.forEach(point => {
                        if (clips.some(item => point.beat >= item.start - 1e-6 && point.beat <= item.end + 1e-6)) return;
                        const x = this.xOf(point.beat);
                        const y = this.autoYOf(auto, top, point.value);
                        ctx.beginPath();
                        ctx.arc(x, y, point.curve ? 3.2 : 4, 0, Math.PI * 2);
                        ctx.fillStyle = point.curve ? '#ffd166' : color;
                        ctx.fill();
                        ctx.strokeStyle = '#111';
                        ctx.lineWidth = 1;
                        ctx.stroke();
                    });
                });
            });

            if (this.drag && this.drag.mode === 'move' && this.drag.moved && this.drag.clip) {
                const targetId = this.drag.targetTrackId || this.drag.track.id;
                const targetIndex = project.tracks.findIndex(track => track.id === targetId);
                if (targetIndex >= 0) {
                    const target = project.tracks[targetIndex];
                    const top = this.rowOf(this.trackRow(targetIndex)) + 4;
                    const height = this.rowH - 9;
                    const delta = this.drag.previewDelta || 0;
                    const ghostStart = Math.max(0, this.drag.clip.start + delta);
                    const gx = this.xOf(ghostStart);
                    const gw = Math.max(6, (this.drag.clip.end - this.drag.clip.start) * this.ppb);
                    ctx.globalAlpha = 0.32;
                    ctx.fillStyle = target.color;
                    ctx.fillRect(gx, top, gw, height);
                    ctx.globalAlpha = 0.9;
                    ctx.setLineDash([5, 4]);
                    ctx.strokeStyle = '#ffffff';
                    ctx.lineWidth = 1.5;
                    ctx.strokeRect(gx + 0.5, top + 0.5, gw, height);
                    ctx.setLineDash([]);
                    if (gw > 40) {
                        ctx.fillStyle = 'rgba(255,255,255,0.85)';
                        ctx.font = '10px system-ui, sans-serif';
                        ctx.fillText(target.name, gx + 6, top + 14);
                    }
                    ctx.globalAlpha = 1;
                }
            }

            if (this.marquee) {
                const rx = Math.min(this.marquee.x0, this.marquee.x1);
                const ry = Math.min(this.marquee.y0, this.marquee.y1);
                const rw = Math.abs(this.marquee.x1 - this.marquee.x0);
                const rh = Math.abs(this.marquee.y1 - this.marquee.y0);
                ctx.fillStyle = 'rgba(255,255,255,0.08)';
                ctx.fillRect(rx, ry, rw, rh);
                ctx.strokeStyle = 'rgba(255,255,255,0.6)';
                ctx.lineWidth = 1;
                ctx.strokeRect(rx + 0.5, ry + 0.5, rw, rh);
            }

            if (this.selecting) {
                const from = Math.min(this.selecting.start, this.selecting.end);
                const to = Math.max(this.selecting.start, this.selecting.end);
                ctx.fillStyle = colors.loopFill;
                ctx.fillRect(this.xOf(from), RULER_H, Math.max(1, (to - from) * this.ppb), height - RULER_H);
                ctx.fillStyle = colors.accent || '#4ea1ff';
                ctx.fillRect(this.xOf(from), 0, Math.max(1, (to - from) * this.ppb), 3);
            }

            const fmtTime = seconds => {
                const total = Math.max(0, seconds || 0);
                const m = Math.floor(total / 60);
                const s2 = Math.floor(total % 60);
                const ms = Math.floor((total - Math.floor(total)) * 1000);
                return String(m).padStart(2, '0') + ':' + String(s2).padStart(2, '0') + '.' + String(ms).padStart(3, '0');
            };
            const beatSeconds = 60 / (this.project.bpm || 120);
            const currentTime = (state.playhead || 0) * beatSeconds;
            const totalTime = Model.totalBeats(this.project) * beatSeconds;
            const label = fmtTime(currentTime) + ' / ' + fmtTime(totalTime);
            ctx.save();
            ctx.font = '11px ui-monospace, monospace';
            const textW = ctx.measureText(label).width;
            ctx.fillStyle = colors.panel || 'rgba(0,0,0,0.5)';
            ctx.fillRect(width - textW - 14, 0, textW + 14, RULER_H);
            ctx.fillStyle = colors.text || '#ddd';
            ctx.textAlign = 'right';
            ctx.textBaseline = 'middle';
            ctx.fillText(label, width - 7, RULER_H / 2 + 1);
            ctx.textAlign = 'left';
            ctx.textBaseline = 'alphabetic';
            ctx.restore();

            if (state.loop && state.loop.on) {
                ctx.fillStyle = colors.loopFill;
                const lx = this.xOf(state.loop.start);
                const lw = (state.loop.end - state.loop.start) * this.ppb;
                ctx.fillRect(lx, RULER_H, lw, height - RULER_H);
            }

            const sel = state.clipSel;
            project.tracks.forEach((track, index) => {
                const top = this.rowOf(this.trackRow(index));
                if (top > height || top + this.rowH < RULER_H) return;
                groupClips(track).forEach(clip => {
                    const x = this.xOf(clip.start);
                    const w = Math.max(6, (clip.end - clip.start) * this.ppb);
                    const y = top + 4;
                    const h = this.rowH - 9;
                    if (x > width || x + w < 0) return;
                    const selected = sel && sel.trackId === track.id && Math.abs(sel.start - clip.start) < 0.01;
                    ctx.globalAlpha = track.mute ? 0.35 : 1;
                    ctx.fillStyle = track.color;
                    ctx.globalAlpha *= 1;
                    ctx.beginPath();
                    const radius = Math.min(6, w / 4);
                    ctx.moveTo(x + radius, y);
                    ctx.lineTo(x + w - radius, y);
                    ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
                    ctx.lineTo(x + w, y + h - radius);
                    ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
                    ctx.lineTo(x + radius, y + h);
                    ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
                    ctx.lineTo(x, y + radius);
                    ctx.quadraticCurveTo(x, y, x + radius, y);
                    ctx.closePath();
                    ctx.fill();

                    const pitches = clip.notes.map(n => n.pitch);
                    const lowest = Math.min.apply(null, pitches);
                    const highest = Math.max.apply(null, pitches);
                    const span = Math.max(6, highest - lowest);
                    const innerTop = y + 13;
                    const innerH = h - 16;
                    ctx.fillStyle = 'rgba(0,0,0,0.35)';
                    clip.notes.forEach(note => {
                        const nx = x + (note.start - clip.start) * this.ppb;
                        const nw = Math.max(1.5, note.dur * this.ppb);
                        const ny = innerTop + (1 - (note.pitch - lowest) / span) * (innerH - 2);
                        ctx.fillRect(nx, ny, nw, 2);
                    });

                    if (clip.region) {
                        ctx.setLineDash([5, 4]);
                        ctx.strokeStyle = track.color;
                        ctx.lineWidth = 1.5;
                        ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);
                        ctx.setLineDash([]);
                    }
                    if (w > 30) {
                        ctx.globalAlpha = 0.95;
                        ctx.fillStyle = 'rgba(0,0,0,0.62)';
                        ctx.font = '10px system-ui, sans-serif';
                        const label = clip.region ? track.name + ' · 空白' : track.name + ' · ' + clip.notes.length;
                        ctx.save();
                        ctx.beginPath();
                        ctx.rect(x + 4, y + 1, w - 8, 12);
                        ctx.clip();
                        ctx.fillText(label, x + 4, y + 11);
                        ctx.restore();
                    }
                    const ready = selected && this.state.clipReady &&
                        this.state.clipReady.trackId === track.id &&
                        Math.abs(this.state.clipReady.start - clip.start) < 1e-6;
                    if (ready) {
                        ctx.globalAlpha = 1;
                        ctx.strokeStyle = '#ffffff';
                        ctx.lineWidth = 2;
                        ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);
                        ctx.fillStyle = 'rgba(255,255,255,0.9)';
                        ctx.fillRect(x + w - 4, y + 3, 3, h - 6);
                        const cy = y + h / 2;
                        [x, x + w + 12].forEach(hx => {
                            ctx.beginPath();
                            ctx.arc(hx, cy, 9, 0, Math.PI * 2);
                            ctx.fillStyle = '#23282f';
                            ctx.fill();
                            ctx.strokeStyle = '#ffffff';
                            ctx.lineWidth = 1.5;
                            ctx.stroke();
                        });
                    }
                    if (this.drag && this.drag.track === track &&
                        (this.drag.mode === 'loop-right' || this.drag.mode === 'loop-left')) {
                        const from = this.drag.mode === 'loop-right' ? this.drag.baseEnd : this.drag.loopStart;
                        const to = this.drag.mode === 'loop-right' ? this.drag.loopEnd : this.drag.baseStart;
                        if (to > from + 0.001) {
                            ctx.globalAlpha = 0.28;
                            ctx.fillStyle = track.color;
                            ctx.fillRect(this.xOf(from), y, Math.max(2, (to - from) * this.ppb), h);
                            ctx.globalAlpha = 1;
                            ctx.setLineDash([4, 3]);
                            ctx.strokeStyle = '#ffffff';
                            ctx.lineWidth = 1;
                            ctx.strokeRect(this.xOf(from) + 0.5, y + 0.5, Math.max(2, (to - from) * this.ppb), h);
                            ctx.setLineDash([]);
                        }
                    }
                    ctx.globalAlpha = 1;
                });

                (track.audio || []).forEach(clip => {
                    const x = this.xOf(clip.start);
                    const w = Math.max(6, clip.dur * this.ppb);
                    const y = top + 4;
                    const h = this.rowH - 9;
                    if (x > width || x + w < 0) return;
                    const selected = state.audioSel && state.audioSel.trackId === track.id && state.audioSel.clipId === clip.id;
                    ctx.globalAlpha = track.mute ? 0.35 : 1;
                    ctx.fillStyle = track.color;
                    ctx.beginPath();
                    const radius = Math.min(5, w / 4);
                    ctx.moveTo(x + radius, y);
                    ctx.lineTo(x + w - radius, y);
                    ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
                    ctx.lineTo(x + w, y + h - radius);
                    ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
                    ctx.lineTo(x + radius, y + h);
                    ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
                    ctx.lineTo(x, y + radius);
                    ctx.quadraticCurveTo(x, y, x + radius, y);
                    ctx.closePath();
                    ctx.fill();

                    const peaks = clip.peaks || [];
                    if (peaks.length && w > 8) {
                        const mid = y + h / 2 + 4;
                        const amp = (h - 16) / 2;
                        ctx.fillStyle = 'rgba(0,0,0,0.42)';
                        ctx.beginPath();
                        for (let i = 0; i < peaks.length; i += 1) {
                            const px = x + (i / Math.max(1, peaks.length - 1)) * w;
                            const ph = Math.max(0.6, peaks[i] * amp);
                            if (i === 0) ctx.moveTo(px, mid - ph);
                            else ctx.lineTo(px, mid - ph);
                        }
                        for (let i = peaks.length - 1; i >= 0; i -= 1) {
                            const px = x + (i / Math.max(1, peaks.length - 1)) * w;
                            const ph = Math.max(0.6, peaks[i] * amp);
                            ctx.lineTo(px, mid + ph);
                        }
                        ctx.closePath();
                        ctx.fill();
                    }

                    if (w > 40) {
                        ctx.globalAlpha = 0.9;
                        ctx.fillStyle = 'rgba(0,0,0,0.6)';
                        ctx.font = '9px system-ui, sans-serif';
                        ctx.fillText(clip.name || '音频', x + 4, y + 11);
                    }
                    const ready = selected && this.state.clipReady &&
                        this.state.clipReady.trackId === track.id &&
                        Math.abs(this.state.clipReady.start - clip.start) < 1e-6;
                    if (ready) {
                        ctx.globalAlpha = 1;
                        ctx.strokeStyle = '#ffffff';
                        ctx.lineWidth = 2;
                        ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);
                        ctx.fillStyle = 'rgba(255,255,255,0.9)';
                        ctx.fillRect(x + w - 4, y + 3, 3, h - 6);
                        const cy = y + h / 2;
                        [x, x + w + 12].forEach(hx => {
                            ctx.beginPath();
                            ctx.arc(hx, cy, 9, 0, Math.PI * 2);
                            ctx.fillStyle = '#23282f';
                            ctx.fill();
                            ctx.strokeStyle = '#ffffff';
                            ctx.lineWidth = 1.5;
                            ctx.stroke();
                        });
                    }
                    if (this.drag && this.drag.track === track &&
                        (this.drag.mode === 'loop-right' || this.drag.mode === 'loop-left')) {
                        const from = this.drag.mode === 'loop-right' ? this.drag.baseEnd : this.drag.loopStart;
                        const to = this.drag.mode === 'loop-right' ? this.drag.loopEnd : this.drag.baseStart;
                        if (to > from + 0.001) {
                            ctx.globalAlpha = 0.28;
                            ctx.fillStyle = track.color;
                            ctx.fillRect(this.xOf(from), y, Math.max(2, (to - from) * this.ppb), h);
                            ctx.globalAlpha = 1;
                            ctx.setLineDash([4, 3]);
                            ctx.strokeStyle = '#ffffff';
                            ctx.lineWidth = 1;
                            ctx.strokeRect(this.xOf(from) + 0.5, y + 0.5, Math.max(2, (to - from) * this.ppb), h);
                            ctx.setLineDash([]);
                        }
                    }
                    ctx.globalAlpha = 1;
                });
            });

            ctx.fillStyle = colors.ruler;
            ctx.fillRect(0, 0, width, RULER_H);
            ctx.strokeStyle = colors.line;
            ctx.beginPath();
            ctx.moveTo(0, RULER_H + 0.5);
            ctx.lineTo(width, RULER_H + 0.5);
            ctx.stroke();
            ctx.fillStyle = colors.text;
            ctx.globalAlpha = 0.55;
            for (let beat = Math.ceil(firstBeat); beat <= lastBeat; beat += 1) {
                const x = this.xOf(beat);
                const strong = beat % bpb === 0;
                ctx.fillRect(Math.floor(x), 0, strong ? 2 : 1, strong ? 7 : 4);
            }
            ctx.globalAlpha = 1;
            for (let bar = Math.ceil(firstBeat / bpb) * bpb; bar <= lastBeat; bar += bpb) {
                const x = this.xOf(bar);
                const barNo = Math.floor(bar / bpb) + 1;
                if (barNo % 4 === 1) {
                    ctx.fillStyle = colors.circle || 'rgba(60,60,70,0.9)';
                    ctx.beginPath();
                    ctx.arc(x + 12, 12, 10, 0, Math.PI * 2);
                    ctx.fill();
                    ctx.fillStyle = '#ffffff';
                    ctx.font = '600 10px system-ui, sans-serif';
                    ctx.textAlign = 'center';
                    ctx.fillText(String(barNo), x + 12, 16);
                    ctx.textAlign = 'left';
                }
                ctx.strokeStyle = colors.bar;
                ctx.beginPath();
                ctx.moveTo(x, 0);
                ctx.lineTo(x, RULER_H);
                ctx.stroke();
            }
            if (state.loop && state.loop.on) {
                ctx.fillStyle = colors.accent;
                [this.xOf(state.loop.start), this.xOf(state.loop.end)].forEach(x => {
                    if (x < 0 || x > width) return;
                    ctx.beginPath();
                    ctx.moveTo(x - 4, 0);
                    ctx.lineTo(x + 4, 0);
                    ctx.lineTo(x, 7);
                    ctx.closePath();
                    ctx.fill();
                });
            }

            const px = this.xOf(state.playhead || 0);
            if (px >= 0 && px <= width) {
                ctx.strokeStyle = colors.accentWarm;
                ctx.lineWidth = 1.5;
                ctx.beginPath();
                ctx.moveTo(px, 0);
                ctx.lineTo(px, height);
                ctx.stroke();
                ctx.fillStyle = colors.accentWarm;
                ctx.beginPath();
                ctx.moveTo(px - 4, 0);
                ctx.lineTo(px + 4, 0);
                ctx.lineTo(px, 7);
                ctx.closePath();
                ctx.fill();
            }

            if (!project.tracks.length) {
                ctx.fillStyle = colors.dim;
                ctx.font = '12px system-ui, sans-serif';
                ctx.fillText('左边点「＋ 轨道」开始，或者用工具里的生成器铺一段伴奏', 16, RULER_H + 32);
            }
        }


        pos(event) {
            const rect = this.canvas.getBoundingClientRect();
            return {x: event.clientX - rect.left, y: event.clientY - rect.top};
        }

        snap(beat) {
            const grid = this.state.snapOn ? this.state.snap : 0.0625;
            return Math.round(beat / grid) * grid;
        }

        bind() {
            const canvas = this.canvas;

            canvas.addEventListener('pointerdown', event => {
                if (this.isPlaying && this.isPlaying()) {
                    if (this.onPause) this.onPause();
                    return;
                }
                const p = this.pos(event);
                this.pointers.set(event.pointerId, p);
                try { canvas.setPointerCapture(event.pointerId); } catch (error) { }

                if (this.pointers.size === 2) {
                    const list = Array.from(this.pointers.values());
                    this.pinch = {
                        dist: Math.hypot(list[0].x - list[1].x, list[0].y - list[1].y),
                        dx: Math.max(8, Math.abs(list[0].x - list[1].x)),
                        dy: Math.max(8, Math.abs(list[0].y - list[1].y)),
                        zoom: this.state.aZoom || 1,
                        rowH: this.rowH,
                        focal: this.beatAt((list[0].x + list[1].x) / 2)
                    };
                    this.drag = null;
                    return;
                }
                if (this.pointers.size > 2) return;

                const playheadX = this.xOf(this.state.playhead || 0);
                if (!this.state.marquee && Math.abs(p.x - playheadX) <= 14 && p.y > RULER_H) {
                    this.startPlayheadPress(p, event);
                    return;
                }

                if (p.y <= RULER_H) {
                    const beat = Math.max(0, this.snap(this.beatAt(p.x)));
                    if ((event.shiftKey || event.altKey) && this.onLoop) {
                        this.onLoop(event.shiftKey ? beat : null, event.altKey ? beat : null);
                        return;
                    }
                    this.startRulerPress(p, event, beat);
                    return;
                }

                const autoRow = this.automationAt(p.y);
                if (autoRow) {
                    const auto = autoRow.auto;
                    const top = autoRow.rowTop;
                    const point = this.automationPointAt(auto, p.x, p.y, top);
                    const beat = Math.max(0, this.snap(this.beatAt(p.x)));
                    const clips = auto.clips || [];
                    const insideClip = clips.filter(clip => beat >= clip.start - 1e-6 && beat <= clip.end + 1e-6)[0] || null;
                    const inside = !!insideClip;
                    if (insideClip) {
                        this.state.clipSel = {trackId: autoRow.track.id, start: insideClip.start, end: insideClip.end, kind: 'automation', clipId: insideClip.id, autoId: auto.id};
                        this.drag = {
                            mode: 'volume-move', kind: 'automation', track: autoRow.track, auto, clip: insideClip, top,
                            startX: p.x, startY: p.y,
                            grabBeat: this.beatAt(p.x) - insideClip.start,
                            duration: insideClip.end - insideClip.start,
                            originStart: insideClip.start,
                            lastStart: insideClip.start,
                            pointOriginals: this.clipPointSnapshots(auto, insideClip),
                            moved: false, longTimer: null
                        };
                        this.drag.longTimer = setTimeout(() => {
                            if (this.drag && this.drag.mode === 'volume-move' && !this.drag.moved) {
                                const drag = this.drag;
                                this.drag = null;
                                if (this.onVolumeClipMenu) this.onVolumeClipMenu(drag.track, drag.auto, drag.clip, event.clientX, event.clientY);
                            }
                        }, 500);
                        this.render();
                        return;
                    }
                    if (point) {
                        this.drag = {
                            mode: 'automation-point', auto, track: autoRow.track, point, top,
                            startX: p.x, startY: p.y, beat0: point.beat, value0: point.value, moved: false, longTimer: null
                        };
                        this.drag.longTimer = setTimeout(() => {
                            if (this.drag && this.drag.mode === 'automation-point' && !this.drag.moved) {
                                const drag = this.drag;
                                this.drag = null;
                                if (this.onAutomationPointMenu) this.onAutomationPointMenu(drag.track, drag.auto, drag.point, event.clientX, event.clientY);
                            }
                        }, 500);
                        this.render();
                        return;
                    }
                    if (inside) return;
                    if (this.onAutomationAddClip) this.onAutomationAddClip(autoRow.track, auto, beat, event.clientX, event.clientY);
                    return;
                }

                const volumeHit = this.volumeClipAt(p.x, p.y);
                if (volumeHit) {
                    this.state.clipSel = {trackId: volumeHit.track.id, start: volumeHit.clip.start, end: volumeHit.clip.end, kind: 'volume', clipId: volumeHit.clip.id, autoId: volumeHit.auto.id};
                    this.render();
                    this.drag = {
                        mode: 'volume-move', track: volumeHit.track, auto: volumeHit.auto, clip: volumeHit.clip, top: volumeHit.top,
                        startX: p.x, startY: p.y,
                        grabBeat: this.beatAt(p.x) - volumeHit.clip.start,
                        duration: volumeHit.clip.end - volumeHit.clip.start,
                        originStart: volumeHit.clip.start,
                        lastStart: volumeHit.clip.start,
                        pointOriginals: this.clipPointSnapshots(volumeHit.auto, volumeHit.clip),
                        moved: false, longTimer: null
                    };
                    this.drag.longTimer = setTimeout(() => {
                        if (this.drag && this.drag.mode === 'volume-move' && !this.drag.moved) {
                            const drag = this.drag;
                            this.drag = null;
                            if (this.onVolumeClipMenu) this.onVolumeClipMenu(drag.track, drag.auto, drag.clip, event.clientX, event.clientY);
                        }
                    }, 500);
                    this.render();
                    return;
                }

                const hit = this.clipAt(p.x, p.y);
                if (hit) {
                    this.ensureClipId(hit.track, hit.clip);
                    this.onSelectTrack(hit.track.id, hit.clip);
                    this.onSelectClip && this.onSelectClip(hit.track, hit.clip, hit.kind || 'notes');
                    const beat = this.beatAt(p.x);
                    const sel = this.state.clipSel;
                    const selected = sel && sel.trackId === hit.track.id && Math.abs(sel.start - hit.clip.start) < 1e-6;
                    const ready = selected && this.state.clipReady &&
                        this.state.clipReady.trackId === hit.track.id &&
                        Math.abs(this.state.clipReady.start - hit.clip.start) < 1e-6;
                    if (hit.kind === 'audio') {
                        this.state.audioSel = {trackId: hit.track.id, clipId: hit.clip.id};
                        const endX = this.xOf(hit.clip.start + hit.clip.dur) + 12;
                        const nearEnd = ready && Math.abs(endX - p.x) < 24;
                        this.drag = {
                            kind: 'audio',
                            mode: nearEnd ? 'audio-stretch' : 'audio-move',
                            baseStart: hit.clip.start,
                            baseEnd: hit.clip.start + hit.clip.dur,
                            track: hit.track,
                            clip: hit.clip,
                            grabBeat: beat,
                            startX: p.x,
                            originStart: hit.clip.start,
                            originDur: hit.clip.dur,
                            moved: false
                        };
                        this.render();
                        return;
                    }
                    this.state.audioSel = null;
                    const nearRight = ready && Math.abs(this.xOf(hit.clip.end) + 12 - p.x) < 24;
                    const nearLeft = ready && Math.abs(this.xOf(hit.clip.start) - p.x) < 24;
                    this.drag = {
                        mode: nearRight ? 'loop-right' : nearLeft ? 'loop-left' : 'move',
                        kind: 'notes',
                        originTrackId: hit.track.id,
                        targetTrackId: hit.track.id,
                        track: hit.track,
                        clip: hit.clip,
                        grabBeat: beat,
                        startX: p.x,
                        startY: p.y,
                        moved: false,
                        originals: hit.clip.notes.map(note => ({note, start: note.start, dur: note.dur})),
                        clipStart: hit.clip.start,
                        clipEnd: hit.clip.end,
                        baseStart: hit.clip.start,
                        baseEnd: hit.clip.end,
                        loopEnd: hit.clip.end,
                        loopStart: hit.clip.start
                    };
                    return;
                }

                const slot = this.slotAt(p.y);
                if (slot === 0) {
                    this.onSelectMaster();
                    return;
                }
                const index = this.trackIndexAt(p.y);
                if (index >= 0) this.onSelectTrack(this.project.tracks[index].id, null);
                const press = {
                    x: p.x, y: p.y, beat: Math.max(0, this.beatAt(p.x)), moved: false, long: false,
                    trackId: index >= 0 ? this.project.tracks[index].id : null,
                    clientX: event.clientX, clientY: event.clientY, timer: null
                };
                press.timer = setTimeout(() => {
                    if (this.emptyPress !== press || press.moved) return;
                    press.long = true;
                    this.state.clipReady = null;
                    this.marquee = {x0: press.x, y0: press.y, x1: press.x, y1: press.y};
                    this.render();
                }, 380);
                this.emptyPress = press;
                this.drag = {
                    mode: 'empty', startX: p.x, startY: p.y, scrollBeat: this.state.aScrollBeat,
                    trackId: press.trackId, emptyBeat: press.beat
                };
            });

            canvas.addEventListener('pointermove', event => {
                if (!this.pointers.has(event.pointerId)) return;
                const p = this.pos(event);
                this.pointers.set(event.pointerId, p);

                if (this.pinch && this.pointers.size >= 2) {
                    const list = Array.from(this.pointers.values());
                    const dx = Math.abs(list[0].x - list[1].x);
                    const dy = Math.abs(list[0].y - list[1].y);
                    if (dx > 8 || dy > 8) {
                        if (Math.abs(dx / this.pinch.dx - 1) > 0.02) {
                            this.state.aZoom = Core.clamp(this.pinch.zoom * dx / this.pinch.dx, 0.2, 8);
                            const centerX = (list[0].x + list[1].x) / 2;
                            this.state.aScrollBeat = Math.max(0, this.pinch.focal - centerX / this.ppb);
                        }
                        if (Math.abs(dy / this.pinch.dy - 1) > 0.02) {
                            this.state.rowH = Core.clamp(this.pinch.rowH * dy / this.pinch.dy, 32, 110);
                            if (this.onRowZoom) this.onRowZoom();
                        }
                        this.render();
                    }
                    return;
                }

                if (this.playheadPress) {
                    const press = this.playheadPress;
                    if (Math.hypot(p.x - press.x, p.y - press.y) > 8 && !press.long) {
                        press.moved = true;
                        clearTimeout(press.timer);
                    }
                    if (press.long) return;
                    if (press.moved) {
                        this.state.playhead = Math.max(0, this.beatAt(p.x));
                        this.onChange();
                        this.render();
                        return;
                    }
                }
                if (this.moveRulerPress(p)) return;
                const drag = this.drag;
                if (!drag) return;
                const dx = p.x - drag.startX;
                const dy = p.y - drag.startY;
                if (Math.abs(dx) > 3 || Math.abs(dy) > 3) drag.moved = true;

                if (drag.mode === 'empty') {
                    const press = this.emptyPress;
                    if (this.marquee) {
                        this.marquee.x1 = p.x;
                        this.marquee.y1 = p.y;
                        this.render();
                        return;
                    }
                    if (press) {
                        if (Math.hypot(p.x - press.x, p.y - press.y) > 14) {
                            press.moved = true;
                            clearTimeout(press.timer);
                        } else {
                            return;
                        }
                    }
                    drag.mode = 'pan';
                    this.state.aScrollBeat = Math.max(0, drag.scrollBeat - (p.x - drag.startX) / this.ppb);
                    this.render();
                    return;
                }
                if (drag.mode === 'automation-point') {
                    if (Math.abs(dx) > 2 || Math.abs(dy) > 2) {
                        drag.moved = true;
                        if (drag.longTimer) { clearTimeout(drag.longTimer); drag.longTimer = null; }
                    }
                    drag.point.beat = Math.max(0, this.snap(this.beatAt(p.x)));
                    drag.point.value = this.autoValueAtY(drag.auto, drag.top, p.y);
                    this.render();
                    return;
                }
                if (drag.mode === 'volume-move') {
                    if (Math.abs(dx) > 8 || Math.abs(dy) > 8) {
                        drag.moved = true;
                        if (drag.longTimer) { clearTimeout(drag.longTimer); drag.longTimer = null; }
                    }
                    if (drag.moved) {
                        const raw = Math.max(0, this.snap(this.beatAt(p.x) - drag.grabBeat));
                        const direction = raw - drag.originStart >= 0 ? 1 : -1;
                        const others = (drag.auto.clips || []).filter(clip => clip !== drag.clip);
                        const start = Math.max(0, this.resolveClipStart(others, raw, drag.duration, direction));
                        if (start !== raw) drag.shifted = true;
                        drag.clip.start = start;
                        drag.clip.end = start + drag.duration;
                        this.moveClipPoints(drag, start);
                        drag.lastStart = start;
                        this.state.clipSel = {trackId: drag.track.id, start, end: start + drag.duration, kind: drag.kind || 'volume', clipId: drag.clip.id, autoId: drag.auto.id};
                        this.render();
                    }
                    return;
                }
                if (drag.mode === 'pan') {
                    this.state.aScrollBeat = Math.max(0, drag.scrollBeat - (p.x - drag.startX) / this.ppb);
                    this.render();
                    return;
                }
                if (drag.mode === 'move') {
                    drag.previewDelta = this.snap(this.beatAt(p.x) - drag.grabBeat);
                    const targetIndex = this.trackIndexAt(p.y);
                    if (targetIndex >= 0) {
                        const target = this.project.tracks[targetIndex];
                        if (target && Engine.isDrumInst(target.inst) === Engine.isDrumInst(drag.track.inst)) {
                            drag.targetTrackId = target.id;
                        }
                    }
                    this.render();
                    return;
                }
                if (drag.mode === 'audio-move') {
                    drag.clip.start = Math.max(0, drag.originStart + this.snap(this.beatAt(p.x) - drag.grabBeat));
                    this.onChange();
                    this.render();
                    return;
                }
                if (drag.mode === 'audio-stretch') {
                    const end = Math.max(drag.clip.start + 0.05, this.snap(this.beatAt(p.x)));
                    drag.clip.dur = Math.max(0.05, end - drag.clip.start);
                    this.onChange();
                    this.render();
                    return;
                }
                if (drag.mode === 'loop-right') {
                    drag.loopEnd = Math.max(drag.baseEnd, this.snap(this.beatAt(p.x)));
                    this.render();
                }
                if (drag.mode === 'loop-left') {
                    drag.loopStart = Math.min(drag.baseStart, Math.max(0, this.snap(this.beatAt(p.x))));
                    this.render();
                }
            });

            canvas.addEventListener('contextmenu', event => {
                const p = this.pos(event);
                const volumeHit = this.volumeClipAt(p.x, p.y);
                if (volumeHit) {
                    event.preventDefault();
                    if (this.onVolumeClipMenu) this.onVolumeClipMenu(volumeHit.track, volumeHit.auto, volumeHit.clip, event.clientX, event.clientY);
                    return;
                }
                const autoRow = this.automationAt(p.y);
                if (!autoRow) return;
                const clickBeat = Math.max(0, this.snap(this.beatAt(p.x)));
                const clickClip = (autoRow.auto.clips || []).filter(clip => clickBeat >= clip.start - 1e-6 && clickBeat <= clip.end + 1e-6)[0];
                if (clickClip) {
                    event.preventDefault();
                    if (this.onVolumeClipMenu) this.onVolumeClipMenu(autoRow.track, autoRow.auto, clickClip, event.clientX, event.clientY);
                    return;
                }
                const point = this.automationPointAt(autoRow.auto, p.x, p.y, autoRow.rowTop);
                if (!point) return;
                event.preventDefault();
                if (this.onAutomationPointMenu) this.onAutomationPointMenu(autoRow.track, autoRow.auto, point, event.clientX, event.clientY);
            });

            const finish = event => {
                this.pointers.delete(event.pointerId);
                if (this.pointers.size < 2) this.pinch = null;
                if (this.playheadPress) {
                    const press = this.playheadPress;
                    this.playheadPress = null;
                    clearTimeout(press.timer);
                    if (!press.long && !press.moved) this.onRuler(press.beat);
                    this.render();
                    return;
                }
                if (this.finishRulerPress(event)) return;
                const drag = this.drag;
                this.drag = null;
                if (!drag) return;
                if (drag.longTimer) { clearTimeout(drag.longTimer); drag.longTimer = null; }
                if (drag.mode === 'automation-point') {
                    if (drag.moved) this.onEdit();
                    else if (this.onAutomationPointMenu) this.onAutomationPointMenu(drag.track, drag.auto, drag.point, event.clientX, event.clientY);
                    this.render();
                    return;
                }
                if (drag.mode === 'volume-move') {
                    if (drag.moved) {
                        if (drag.shifted && this.onClipShift) this.onClipShift((drag.kind === 'automation' ? '自动化' : '音量') + '乐段重叠，已移动到旁边的空位');
                        this.onEdit();
                    } else if (this.onVolumeClipMenu) {
                        this.onVolumeClipMenu(drag.track, drag.auto, drag.clip, event.clientX, event.clientY);
                    }
                    this.render();
                    return;
                }
                if (drag.mode === 'loop-right' || drag.mode === 'loop-left') {
                    if (drag.moved) {
                        if (drag.clip && drag.clip.region) {
                            this.stretchRegion(drag.track, drag.clip, drag.loopStart, drag.loopEnd);
                        } else {
                            this.rebuildLoop(drag.track, drag.baseStart, drag.baseEnd, drag.loopStart, drag.loopEnd);
                        }
                        this.state.clipSel = {trackId: drag.track.id, start: drag.loopStart, end: drag.loopEnd, kind: 'notes'};
                        this.onEdit();
                        this.render();
                    } else {
                        this.handleClipTap(drag, event);
                    }
                    this.drag = null;
                    return;
                }
                if (drag.mode === 'empty') {
                    const press = this.emptyPress;
                    this.emptyPress = null;
                    if (press) clearTimeout(press.timer);
                    if (this.marquee) {
                        const rect = this.marquee;
                        this.marquee = null;
                        const tiny = Math.hypot(rect.x1 - rect.x0, rect.y1 - rect.y0) < 6;
                        const clips = this.clipsInRect(rect);
                        this.render();
                        if (tiny) {
                            if (this.onEmptyLongPress) this.onEmptyLongPress(press && press.trackId, press && press.beat, event.clientX, event.clientY);
                        } else if (clips.length && this.onMultiMenu) {
                            this.onMultiMenu(clips, event.clientX, event.clientY);
                        }
                        return;
                    }
                    if (press && press.long) {
                        this.render();
                        if (this.onEmptyLongPress) this.onEmptyLongPress(press.trackId, press.beat, event.clientX, event.clientY);
                        return;
                    }
                    if (press && !press.moved && press.trackId && this.onEmptyTap) {
                        this.onEmptyTap(press.trackId, press.beat, event.clientX, event.clientY);
                    }
                    this.drag = null;
                    return;
                }
                if (drag.mode === 'audio-move' || drag.mode === 'audio-stretch') {
                    if (drag.moved) {
                        if (drag.mode === 'audio-move') this.resolveMovedClipOverlap(drag, drag.track.id);
                        this.onEdit();
                    } else this.handleClipTap(drag, event);
                } else if (drag.mode === 'move' || drag.mode === 'stretch') {
                    if (drag.moved) {
                        if (drag.mode === 'move' && drag.previewDelta) {
                            const delta = Math.max(drag.previewDelta, -drag.clip.start);
                            if (drag.clip.region) {
                                const region = (drag.track.clipRegions || []).filter(item => item.id === drag.clip.id)[0];
                                if (region) {
                                    region.start = Math.max(0, drag.clip.start + delta);
                                    region.end = region.start + Math.max(0.25, drag.clip.end - drag.clip.start);
                                }
                            } else {
                                drag.originals.forEach(item => {
                                    item.note.start = Math.max(0, item.start + delta);
                                });
                            }
                        }
                        if (drag.targetTrackId && drag.targetTrackId !== drag.track.id) {
                            this.moveClipToTrack(drag, drag.targetTrackId);
                        }
                        this.resolveMovedClipOverlap(drag, drag.targetTrackId || drag.track.id);
                        this.onEdit();
                    } else {
                        this.handleClipTap(drag, event);
                    }
                }
                this.render();
            };
            canvas.addEventListener('pointerup', finish);
            canvas.addEventListener('pointercancel', event => {
                this.pointers.delete(event.pointerId);
                this.drag = null;
                this.pinch = null;
            });

            canvas.addEventListener('wheel', event => {
                event.preventDefault();
                if (event.ctrlKey || event.metaKey) {
                    const p = this.pos(event);
                    const focal = this.beatAt(p.x);
                    this.state.aZoom = Core.clamp((this.state.aZoom || 1) * (event.deltaY > 0 ? 1 / 1.15 : 1.15), 0.2, 8);
                    this.state.aScrollBeat = Math.max(0, focal - p.x / this.ppb);
                } else if (event.shiftKey) {
                    this.state.aScrollBeat = Math.max(0, this.state.aScrollBeat + event.deltaY / this.ppb);
                } else {
                    const maxScroll = Math.max(0, this.project.tracks.length * this.rowH + RULER_H - this.height);
                    this.state.aScrollY = Core.clamp((this.state.aScrollY || 0) + event.deltaY, 0, maxScroll);
                    if (this.onScroll) this.onScroll();
                }
                this.render();
            }, {passive: false});
        }

        startPlayheadPress(p, event) {
            const beat = Math.max(0, this.snap(this.state.playhead || 0));
            const press = {
                x: p.x, y: p.y, beat, moved: false, long: false,
                clientX: event.clientX, clientY: event.clientY, timer: null
            };
            this.playheadPress = press;
            press.timer = setTimeout(() => {
                if (this.playheadPress !== press || press.moved) return;
                press.long = true;
                if (this.onTimeLongPress) {
                    this.onTimeLongPress(beat, !!this.state.timeSel, press.clientX, press.clientY);
                }
            }, 380);
        }

        startRulerPress(p, event, beat) {
            const sel = this.state.timeSel;
            const inside = sel && beat >= sel.start - 1e-9 && beat <= sel.end + 1e-9;
            this.rulerPress = {
                x: p.x, y: p.y, beat, inside, had: !!sel, moved: false, long: false,
                clientX: event.clientX, clientY: event.clientY, timer: null
            };
            const press = this.rulerPress;
            press.timer = setTimeout(() => {
                if (this.rulerPress !== press || press.moved) return;
                press.long = true;
                if (inside) {
                    press.menuShown = true;
                    if (this.onTimeMenu) this.onTimeMenu(press.clientX, press.clientY);
                    return;
                }
                if (this.onTimeClear) this.onTimeClear();
                press.armSelect = true;
            }, 380);
        }

        moveRulerPress(p) {
            const press = this.rulerPress;
            if (!press) return false;
            if (Math.hypot(p.x - press.x, p.y - press.y) > 14 && !press.long) {
                press.moved = true;
                clearTimeout(press.timer);
                return false;
            }
            if (!this.selecting && press.armSelect) {
                press.armSelect = false;
                this.selecting = {start: press.beat, end: press.beat};
            }
            if (this.selecting) {
                const beat = Math.max(0, this.beatAt(p.x));
                this.selecting.end = beat;
                this.render();
                return true;
            }
            return false;
        }

        finishRulerPress(event) {
            const press = this.rulerPress;
            this.rulerPress = null;
            if (!press) return false;
            clearTimeout(press.timer);
            if (this.selecting) {
                const from = Math.min(this.selecting.start, this.selecting.end);
                const to = Math.max(this.selecting.start, this.selecting.end);
                this.selecting = null;
                if (to - from >= 0.25) {
                    if (this.onTimeSelect) this.onTimeSelect(from, to);
                } else {
                    this.render();
                }
                return true;
            }
            if (press.long) {
                if (!press.menuShown && this.onTimeLongPress) {
                    this.onTimeLongPress(press.beat, press.had, press.clientX, press.clientY);
                }
                return true;
            }
            if (!press.moved) {
                this.onRuler(Math.max(0, this.snap(this.beatAt(press.x))));
            }
            return true;
        }

        handleClipTap(drag, event) {
            if (!drag || !drag.clip) return;
            const key = drag.track.id + ':' + (drag.clip.id || drag.clip.start);
            const now = Date.now();
            if (this.lastTap && this.lastTap.key === key && now - this.lastTap.time < 420) {
                this.lastTap = null;
                this.onOpenTrack(drag.track.id, drag.clip, drag.kind);
                return;
            }
            this.lastTap = {key, time: now};
            if (this.onClipMenu) {
                this.onClipMenu(drag.track, drag.clip, drag.kind || 'notes',
                    event ? event.clientX : 0, event ? event.clientY : 0);
            }
        }

        follow(beat) {
            if (!this.state.follow) return;
            const visible = this.width / this.ppb;
            if (!(visible > 0)) return;
            const target = Math.max(0, beat - visible * 0.25);
            const max = Math.max(0, Model.totalBeats(this.project) - visible * 0.5);
            this.state.aScrollBeat = Math.min(max, target);
        }
    }

    return {View, groupClips, ROW_H, RULER_H};
})();


/* GMW · 底部钢琴：左右拖动换音区，竖向拖动留给走带栏 */
const Keyboard = (() => {
    const BLACK = [1, 3, 6, 8, 10];
    const WHITE = [0, 2, 4, 5, 7, 9, 11];
    const VISIBLE_WHITES = 21;

    const whitePitches = (() => {
        const list = [];
        for (let pitch = 0; pitch <= 127; pitch += 1) {
            if (WHITE.indexOf(pitch % 12) >= 0) list.push(pitch);
        }
        return list;
    })();

    const blackPitches = (() => {
        const list = [];
        for (let pitch = 0; pitch <= 127; pitch += 1) {
            if (BLACK.indexOf(pitch % 12) >= 0) list.push(pitch);
        }
        return list;
    })();

    const whitesBelow = pitch => {
        let count = 0;
        for (let i = 0; i < whitePitches.length; i += 1) {
            if (whitePitches[i] < pitch) count += 1;
            else break;
        }
        return count;
    };

    class Piano {
        constructor(options) {
            const opts = options || {};
            this.canvas = opts.canvas;
            this.ctx = this.canvas.getContext('2d');
            this.state = opts.state;
            this.onPress = opts.onPress || (() => {});
            this.onRelease = opts.onRelease || (() => {});
            this.pointers = new Map();
            this.pressed = new Set();
            this.keys = [];
            this.activeColors = new Map();
            this.drag = null;
            if (this.state.keysOffset == null) this.state.keysOffset = whitesBelow(48);
            this.bind();
            this.resize();
        }

        get width() { return this.canvas.width / (this.dpr || 1); }

        get height() { return this.canvas.height / (this.dpr || 1); }

        get whiteW() { return this.width / VISIBLE_WHITES; }

        get maxOffset() { return Math.max(0, whitePitches.length - VISIBLE_WHITES); }

        get offset() { return Core.clamp(this.state.keysOffset || 0, 0, this.maxOffset); }

        resize() {
            const rect = this.canvas.parentElement.getBoundingClientRect();
            const width = Math.max(240, Math.floor(rect.width));
            const height = Math.max(64, Math.floor(rect.height));
            this.dpr = Math.min(2, window.devicePixelRatio || 1);
            this.canvas.width = Math.floor(width * this.dpr);
            this.canvas.height = Math.floor(height * this.dpr);
            this.canvas.style.width = width + 'px';
            this.canvas.style.height = height + 'px';
            this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
            this.layout();
            this.render();
        }

        setActive(map) {
            const next = map instanceof Map ? map : new Map();
            let changed = next.size !== this.activeColors.size;
            if (!changed) {
                for (const [pitch, color] of next) {
                    if (this.activeColors.get(pitch) !== color) { changed = true; break; }
                }
            }
            if (!changed) return;
            this.activeColors = next;
            this.render();
        }

        setOffset(value) {
            this.state.keysOffset = Core.clamp(value, 0, this.maxOffset);
            this.layout();
            this.render();
        }

        scrollBy(dxPixels) {
            this.setOffset(this.offset + dxPixels / this.whiteW);
        }

        layout() {
            const W = this.whiteW;
            const H = this.height;
            const offset = this.offset;
            const keys = [];
            const blackW = W * 0.6;

            whitePitches.forEach((pitch, index) => {
                const x = (index - offset) * W;
                if (x > this.width || x + W < 0) return;
                keys.push({pitch, x, y: 0, w: W, h: H, black: false});
                const pc = pitch % 12;
                if ([0, 2, 5, 7, 9].indexOf(pc) >= 0 && pitch + 1 <= 127) {
                    const bx = (index + 1 - offset) * W - blackW / 2;
                    if (bx < this.width && bx + blackW > 0) {
                        keys.push({pitch: pitch + 1, x: bx, y: 0, w: blackW, h: H * 0.62, black: true});
                    }
                }
            });
            this.keys = keys;
        }

        pitchAt(x, y) {
            for (let i = this.keys.length - 1; i >= 0; i -= 1) {
                const key = this.keys[i];
                if (!key.black) continue;
                if (y <= key.h && x >= key.x && x <= key.x + key.w) return key.pitch;
            }
            for (let i = 0; i < this.keys.length; i += 1) {
                const key = this.keys[i];
                if (!key.black && x >= key.x && x <= key.x + key.w) return key.pitch;
            }
            return null;
        }

        pos(event) {
            const rect = this.canvas.getBoundingClientRect();
            return {x: event.clientX - rect.left, y: event.clientY - rect.top};
        }

        press(pitch) {
            if (pitch == null || this.pressed.has(pitch)) return;
            this.pressed.add(pitch);
            this.onPress(pitch);
            this.render();
        }

        release(pitch) {
            if (pitch == null || !this.pressed.has(pitch)) return;
            this.pressed.delete(pitch);
            this.onRelease(pitch);
            this.render();
        }

        bind() {
            const canvas = this.canvas;

            canvas.addEventListener('pointerdown', event => {
                const p = this.pos(event);
                const pitch = this.pitchAt(p.x, p.y);
                try { canvas.setPointerCapture(event.pointerId); } catch (error) { }
                const entry = {x: p.x, y: p.y, pitch, off: this.offset, scrolling: false};
                this.pointers.set(event.pointerId, entry);
                if (this.pointers.size === 1) this.drag = {id: event.pointerId, x: p.x, off: this.offset, active: false};
                this.press(pitch);
            });

            canvas.addEventListener('pointermove', event => {
                if (!this.pointers.has(event.pointerId)) return;
                const p = this.pos(event);
                const entry = this.pointers.get(event.pointerId);
                const drag = this.drag;

                if (drag && drag.id === event.pointerId) {
                    const dx = p.x - drag.x;
                    if (!drag.active && Math.abs(dx) > 6) {
                        drag.active = true;
                        entry.scrolling = true;
                        this.release(entry.pitch);
                        entry.pitch = null;
                    }
                    if (drag.active) {
                        this.setOffset(drag.off - dx / this.whiteW);
                        return;
                    }
                }

                const pitch = this.pitchAt(p.x, p.y);
                if (pitch !== entry.pitch) {
                    this.release(entry.pitch);
                    entry.pitch = pitch;
                    this.press(pitch);
                }
            });

            const up = event => {
                const entry = this.pointers.get(event.pointerId);
                if (entry) {
                    this.release(entry.pitch);
                    this.pointers.delete(event.pointerId);
                }
                if (this.drag && this.drag.id === event.pointerId) this.drag = null;
            };
            canvas.addEventListener('pointerup', up);
            canvas.addEventListener('pointercancel', up);
            canvas.addEventListener('pointerleave', event => {
                if (event.buttons) return;
                up(event);
            });
        }

        roundRect(ctx, x, y, w, h, r) {
            const radius = Math.min(r, w / 2, h / 2);
            ctx.beginPath();
            ctx.moveTo(x, y);
            ctx.lineTo(x + w, y);
            ctx.lineTo(x + w, y + h - radius);
            ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
            ctx.lineTo(x + radius, y + h);
            ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
            ctx.closePath();
        }

        render() {
            const ctx = this.ctx;
            const colors = this.state.colors || Widgets.DARK;
            const width = this.width;
            const height = this.height;
            ctx.clearRect(0, 0, width, height);
            ctx.fillStyle = colors.keyboard || '#0d0d12';
            ctx.fillRect(0, 0, width, height);

            this.keys.filter(key => !key.black).forEach(key => {
                const playing = this.activeColors.get(key.pitch);
                const active = this.pressed.has(key.pitch) || !!playing;
                const activeColor = playing || (colors.accent || '#4ea1ff');
                const grad = ctx.createLinearGradient ? ctx.createLinearGradient(0, 0, 0, height) : null;
                if (grad) {
                    grad.addColorStop(0, active ? activeColor : '#f6f6f8');
                    grad.addColorStop(0.82, active ? activeColor : '#ececf0');
                    grad.addColorStop(1, active ? activeColor : '#dcdce4');
                }
                ctx.fillStyle = grad || (active ? activeColor : '#ececf0');
                this.roundRect(ctx, key.x + 0.5, 0, key.w - 1, height, key.w * 0.14);
                ctx.fill();
                ctx.strokeStyle = 'rgba(0,0,0,0.22)';
                ctx.lineWidth = 1;
                ctx.stroke();
                if (key.pitch % 12 === 0) {
                    ctx.fillStyle = active ? '#08121f' : '#6b6b78';
                    ctx.font = '9px system-ui, sans-serif';
                    ctx.fillText(Core.midiName(key.pitch), key.x + 4, height - 7);
                }
            });

            this.keys.filter(key => key.black).forEach(key => {
                const playing = this.activeColors.get(key.pitch);
                const active = this.pressed.has(key.pitch) || !!playing;
                const activeColor = playing || (colors.accent || '#4ea1ff');
                const bw = key.w;
                const grad = ctx.createLinearGradient ? ctx.createLinearGradient(0, 0, 0, key.h) : null;
                if (grad) {
                    grad.addColorStop(0, active ? activeColor : '#2c2c36');
                    grad.addColorStop(0.72, active ? activeColor : '#17171f');
                    grad.addColorStop(1, active ? activeColor : '#0c0c12');
                }
                ctx.fillStyle = grad || (active ? activeColor : '#1b1b24');
                this.roundRect(ctx, key.x, 0, bw, key.h, Math.min(6, bw * 0.25));
                ctx.fill();
                ctx.fillStyle = 'rgba(255,255,255,0.12)';
                ctx.fillRect(key.x + 1.5, 2, Math.max(1, bw * 0.18), key.h - 6);
            });
        }
    }

    return {Piano, whitePitches};
})();


/* GMW · 三个抽屉面板：FX / 项目 / 工具（生成器、编辑、和弦） */
const Panels = (() => {
    const el = Widgets.el;
    const option = Widgets.option;

    const pad2 = n => (n < 10 ? '0' : '') + n;
    const fmtDate = ts => {
        if (!ts) return '—';
        const date = new Date(ts);
        return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate()) +
            ' ' + pad2(date.getHours()) + ':' + pad2(date.getMinutes());
    };

    const section = (title, body, open) => {
        const details = el('details', {class: 'gmw-section'}, [el('summary', {text: title}), body]);
        if (open) details.open = true;
        return details;
    };

    const knob = (ui, options) => new Widgets.Knob(Object.assign({
        size: 48,
        onCommit: () => ui.commit()
    }, options)).element;


    const buildFx = ui => {
        const node = el('div', {class: 'gmw-drawer-body'});
        const project = ui.state.project;

        const master = ui.state.masterSelected;
        const track = master ? null : ui.activeTrack();
        const bus = master ? project.master : track;
        if (bus && (master || Model.trackType(track) === 'effect')) {
            const meter = el('div', {class: 'gmw-meter', style: 'height:32px'}, [el('i')]);
            if (master) ui.masterMeterEl = meter.firstChild;
            const control = (key, label, min) => knob(ui, {
                label, min, max: 1, step: 0.01, value: bus[key] ?? 0,
                format: v => key === 'pan' ? (v === 0 ? '中' : (v < 0 ? '左' : '右') + Math.round(Math.abs(v) * 100)) : Math.round(v * 100) + '%',
                onInput: v => { bus[key] = v; ui.liveMix(); },
                onCommit: () => { ui.commit(); ui.refreshAll(); }
            });
            node.append(section(master ? 'MASTER' : 'AUX · ' + track.name, el('div', {class: 'gmw-row'}, [
                control('vol', master ? '主音量' : '音量', 0), control('pan', '声像', -1), ...(master ? [meter] : [])
            ]), true));
        }
        if (master) {
            appendChain(node, ui, project.master, null);
            return node;
        }

        if (!track) {
            node.append(el('div', {class: 'gmw-hint', text: '先选一条轨道。'}));
            return node;
        }
        if (!track.fx) track.fx = Model.defaultFx();

        const isKit = Engine.instOf(track.inst).kind === 'kit';
        const fxOnly = Model.trackType(track) === 'effect' || Model.trackType(track) === 'audio';
        node.append(el('div', {class: 'gmw-drawer-head'}, [
            el('span', {class: 'gmw-dot', style: 'background:' + track.color}),
            el('b', {text: track.name}),
            el('span', {class: 'gmw-grow'}),
            el('span', {class: 'gmw-dim', text: Model.trackType(track) === 'effect' ? '效果轨 · AUX' : Model.trackType(track) === 'audio' ? 'Audio Clip Track' : Engine.instOf(track.inst).name})
        ]));

        const tabs = [['tone', '音色'], ['filter', '滤波'], ['env', '包络']];
        if (!fxOnly) {
            ui.fxTab = tabs.some(pair => pair[0] === ui.fxTab) ? ui.fxTab : 'tone';
            node.append(el('div', {class: 'gmw-tabs'}, tabs.map(pair => el('button', {
                class: pair[0] === ui.fxTab ? 'on' : '',
                text: pair[1],
                onclick: () => { ui.fxTab = pair[0]; ui.renderFx(); }
            }))));
        }

        if (!fxOnly) {
        const base = Engine.instFor(track);
        const env = base.env || {};
        const filter = base.filter || {};
        const setTone = (key, value) => {
            track.tone = track.tone || {};
            track.tone[key] = value;
            ui.liveMix();
        };

        if (ui.fxTab === 'tone') {
            const instSelect = el('select', {onchange: event => {
                track.inst = event.target.value;
                ui.commit();
                ui.refreshAll();
                ui.renderFx();
                ui.audition(track, 60);
            }});
            const groups = {};
            Object.keys(Engine.INSTRUMENTS).forEach(id => {
                const inst = Engine.INSTRUMENTS[id];
                if (!groups[inst.group]) groups[inst.group] = el('optgroup', {label: inst.group});
                groups[inst.group].append(option(id, inst.name, track.inst === id));
            });
            Object.keys(groups).forEach(key => instSelect.append(groups[key]));
            node.append(el('div', {class: 'gmw-row'}, [el('label', {text: '乐器'}), instSelect]));
            if (!isKit) {
                node.append(el('div', {class: 'gmw-knob-row'}, [
                    knob(ui, {
                        label: '移调', min: -24, max: 24, step: 1, value: Number(track.tone && track.tone.transpose) || 0,
                        format: v => (v > 0 ? '+' : '') + Math.round(v) + ' 半音',
                        onInput: v => setTone('transpose', Math.round(v))
                    })
                ]));
            } else {
                node.append(el('div', {class: 'gmw-hint', text: '鼓组没有音色包络；移调会改变鼓件音高。'}));
            }
        } else if (ui.fxTab === 'filter' && !isKit) {
            node.append(el('div', {class: 'gmw-knob-row'}, [
                knob(ui, {
                    label: '截止', min: 80, max: 18000, step: 10,
                    value: filter.freq == null ? 3000 : filter.freq,
                    format: Widgets.fmtFreq,
                    onInput: v => setTone('cutoff', v)
                }),
                knob(ui, {
                    label: '共振', min: 0.1, max: 24, step: 0.1,
                    value: filter.q == null ? 0.7 : filter.q,
                    format: v => v.toFixed(1),
                    onInput: v => setTone('resonance', v)
                })
            ]));
        } else if (ui.fxTab === 'env' && !isKit) {
            node.append(el('div', {class: 'gmw-knob-row'}, [
                knob(ui, {label: '起音', min: 0.002, max: 2, step: 0.002, value: env.a == null ? 0.01 : env.a,
                    format: v => v.toFixed(2) + 's', onInput: v => setTone('attack', v)}),
                knob(ui, {label: '衰减', min: 0.01, max: 3, step: 0.01, value: env.d == null ? 0.2 : env.d,
                    format: v => v.toFixed(2) + 's', onInput: v => setTone('decay', v)}),
                knob(ui, {label: '延音', min: 0, max: 1, step: 0.01, value: env.s == null ? 0.6 : env.s,
                    format: v => Math.round(v * 100) + '%', onInput: v => setTone('sustain', v)}),
                knob(ui, {label: '释放', min: 0.02, max: 4, step: 0.01, value: env.r == null ? 0.3 : env.r,
                    format: v => v.toFixed(2) + 's', onInput: v => setTone('release', v)})
            ]));
        } else {
            node.append(el('div', {class: 'gmw-hint', text: '鼓组没有这些参数。'}));
        }
        }

        appendChain(node, ui, track, track);

        if (!Array.isArray(track.fx)) track.fx = [];
        node.append(el('div', {class: 'gmw-drawer-sub', text: '发送'}));
        if (track.sendOn !== false) node.append(el('div', {class: 'gmw-send-row'}, [
            el('button', {
                class: 'gmw-switch on', title: '发送开关',
                onclick: event => {
                    track.sendOn = track.sendOn === false;
                    event.currentTarget.classList.toggle('on', track.sendOn);
                    ui.liveMix();
                    ui.commit();
                }
            }),
            el('span', {class: 'gmw-ico chev-r'}),
            el('span', {class: 'gmw-send-name', text: 'MASTER · 混响'}),
            el('input', {
                type: 'range', class: 'gmw-mix-pan', min: '0', max: '100', step: '1',
                value: String(Math.round(track.send * 100)), title: '发送量',
                style: 'width:78px',
                oninput: event => {
                    track.send = Number(event.target.value) / 100;
                    ui.touchParam('send');
                    ui.liveMix();
                },
                onchange: () => ui.commit()
            }),
            el('button', {
                class: 'gmw-mini', html: '<span class="gmw-ico close"></span>', title: '移除发送',
                onclick: () => {
                    track.send = 0;
                    track.sendOn = false;
                    ui.commit();
                    ui.liveMix();
                    ui.renderFx();
                }
            })
        ]));
        if (!Array.isArray(track.sends)) track.sends = [];
        track.sends.forEach(send => {
            const target = ui.state.project.tracks.filter(item => item.id === send.targetId)[0];
            if (!target) return;
            node.append(el('div', {class: 'gmw-send-row'}, [
                el('button', {
                    class: 'gmw-switch' + (send.on === false ? '' : ' on'), title: '效果轨发送开关',
                    onclick: event => {
                        send.on = send.on === false;
                        event.currentTarget.classList.toggle('on', send.on !== false);
                        ui.liveMix();
                        ui.commit();
                    }
                }),
                el('span', {class: 'gmw-ico chev-r'}),
                el('span', {class: 'gmw-send-name', text: target.name}),
                el('input', {
                    type: 'range', class: 'gmw-mix-pan', min: '0', max: '100', step: '1',
                    value: String(Math.round((send.amount == null ? 0.2 : send.amount) * 100)), title: '发送量',
                    style: 'width:78px',
                    oninput: event => {
                        send.amount = Number(event.target.value) / 100;
                        ui.liveMix();
                    },
                    onchange: () => ui.commit()
                }),
                el('button', {
                    class: 'gmw-mini', html: '<span class="gmw-ico close"></span>', title: '移除发送',
                    onclick: () => {
                        track.sends = track.sends.filter(item => item !== send);
                        ui.commit();
                        ui.liveMix();
                        ui.renderFx();
                    }
                })
            ]));
        });
        node.append(el('button', {
            class: 'gmw-add-module small',
            html: '<span class="gmw-plus-circle"></span>添加发送',
            onclick: event => {
                const targets = [{id: '__master__', name: 'MASTER · 混响'}].concat(ui.state.project.tracks.filter(item => Model.trackType(item) === 'effect' && item.id !== track.id));
                ui.showMenu(event.currentTarget, targets.map(target => ({
                    label: target.name,
                    action: () => {
                        if (target.id === '__master__') {
                            track.sendOn = true;
                            if (!(Number(track.send) > 0)) track.send = 0.2;
                            ui.commit();
                            ui.liveMix();
                            ui.renderFx();
                            return;
                        }
                        if (track.sends.some(send => send.targetId === target.id)) {
                            ui.flash('已经发送到 ' + target.name);
                            return;
                        }
                        const before = Model.routeErrors(ui.state.project).join('|');
                        const pending = {targetId: target.id, amount: 0.2, on: true};
                        track.sends.push(pending);
                        const after = Model.routeErrors(ui.state.project);
                        const added = after.filter(message => before.indexOf(message) < 0);
                        ui.commit();
                        ui.liveMix();
                        ui.refreshAll();
                        if (added.length) ui.notifyError(added.join('\n'));
                    }
                })));
            }
        }));

        node.append(el('div', {class: 'gmw-hint', text: '旋钮上下拖动改值。新建自动化请用轨道菜单。'}));
        return node;
    };

    const appendChain = (node, ui, owner, track) => {
        if (!Array.isArray(owner.fx)) owner.fx = [];
        const chain = el('div', {class: 'gmw-fx-chain'});
        for (const fx of owner.fx) {
            if (Model.acceptsFx(fx.type, track)) chain.append(buildFxModule(ui, owner.fx, fx, track));
            else chain.append(el('div', {class: 'gmw-fx bypassed'}, [
                el('span', {text: (Model.FX_TYPES[fx.type]?.name || '未知效果') + ' · 不适用，已旁通'}),
                el('button', {text: '移除', onclick: () => {
                    const index = owner.fx.indexOf(fx);
                    if (index < 0) return;
                    owner.fx.splice(index, 1); ui.commit(); ui.liveMix(); ui.renderFx();
                }})
            ]));
        }
        node.append(el('div', {class: 'gmw-drawer-sub', text: '效果链'}), chain, modulePicker(ui, owner, track));
    };

    const buildFxModule = (ui, fxArray, fx, track) => {
        const spec = Model.FX_TYPES[fx.type] || Model.FX_TYPES.delay;
        const params = fx.params;

        const head = el('div', {class: 'gmw-fx-head'}, [
            el('button', {
                class: 'gmw-mini' + (fx.on === false ? '' : ' on'),
                html: '<span class="gmw-ico power"></span>',
                title: '旁通',
                onclick: event => {
                    fx.on = fx.on === false;
                    event.currentTarget.classList.toggle('on', fx.on !== false);
                    ui.commit();
                    ui.liveMix();
                    ui.renderFx();
                }
            }),
            el('b', {text: spec.name}),
            el('span', {class: 'gmw-grow'}),
            el('button', {
                class: 'gmw-mini', html: '<span class="gmw-ico close"></span>', title: '删除',
                onclick: () => {
                    const index = fxArray.indexOf(fx);
                    if (index >= 0) fxArray.splice(index, 1);
                    ui.commit();
                    ui.liveMix();
                    ui.renderFx();
                }
            })
        ]);

        const body = el('div', {class: 'gmw-fx-body'});
        const setParam = (key, value) => {
            params[key] = value;
            ui.rememberFxParam(track, fx, key);
            ui.liveMix();
        };

        (spec.choices || []).forEach(choice => {
            const options = choice.options || [];
            if (!options.length) return;
            if (options.length <= 3) {
                body.append(el('div', {class: 'gmw-grid3'}, options.map(pair => el('button', {
                    class: String(params[choice.key]) === String(pair[0]) ? 'on' : '',
                    text: pair[1],
                    onclick: () => {
                        params[choice.key] = pair[0];
                        ui.rememberFxParam(track, fx, choice.key);
                        ui.liveMix();
                        ui.commit();
                        ui.renderFx();
                    }
                }))));
            } else {
                const select = el('select', {
                    onchange: event => {
                        params[choice.key] = Number(event.target.value);
                        ui.rememberFxParam(track, fx, choice.key);
                        ui.liveMix();
                        ui.commit();
                    }
                });
                options.forEach(pair => select.append(option(pair[0], pair[1], String(params[choice.key]) === String(pair[0]))));
                body.append(el('div', {class: 'gmw-row'}, [
                    el('label', {text: choice.label || '模式'}), select
                ]));
            }
        });

        const knobs = (spec.knobs || []).slice();
        for (let i = 0; i < knobs.length; i += 3) {
            body.append(el('div', {class: 'gmw-knob-row'}, knobs.slice(i, i + 3).map(item => {
                const element = knob(ui, {
                    label: item.label,
                    min: item.min,
                    max: item.max,
                    step: item.step,
                    value: params[item.key] == null ? item.min : Number(params[item.key]),
                    format: v => Widgets.fmtValue(item.fmt, v),
                    onInput: v => setParam(item.key, v)
                });
                element.addEventListener('pointerdown', () => ui.rememberFxParam(track, fx, item.key));
                return element;
            })));
        }

        return el('div', {class: 'gmw-fx' + (fx.on === false ? ' bypassed' : '')}, [head, body]);
    };

    const modulePicker = (ui, owner, track) => el('button', {
        class: 'gmw-add-module',
        html: '<span class="gmw-plus-circle"></span>添加模块',
        onclick: () => {
            const entries = Object.keys(Model.FX_TYPES).filter(id => Model.acceptsFx(id, track)).map(id => ({
                id,
                label: Model.FX_TYPES[id].cat + ' · ' + Model.FX_TYPES[id].name
            }));
            ui.openPickList('添加模块', entries, id => {
                const current = ui.state.masterSelected ? ui.state.project.master : ui.activeTrack();
                if (current !== owner || !Model.acceptsFx(id, track)) { ui.flash('当前轨道不适用此效果'); return; }
                const fxArray = owner.fx;
                if (fxArray.length >= 8) { ui.flash('一条链最多 8 个模块'); return; }
                fxArray.push(Model.createFx(id));
                ui.commit();
                ui.liveMix();
                ui.renderFx();
            });
        }
    });


    const buildProject = (ui, tab) => {
        const project = ui.state.project;
        const node = el('div', {class: 'gmw-drawer-body'});
        const tabs = el('div', {class: 'gmw-project-tabs'}, [
            ['songs', '歌曲'], ['project', '工程'], ['shop', '商店'], ['about', '关于']
        ].map(pair => el('button', {
            class: tab === pair[0] ? 'on' : '',
            text: pair[1],
            onclick: () => ui.openProjectTab(pair[0])
        })));
        node.append(tabs);

        if (tab === 'songs') {
            const list = el('div', {class: 'gmw-song-list'});
            node.append(list, el('div', {class: 'gmw-hint', text: '作品里保存过的工程文件（「保存」写进去的那些）。'}));
            const load = ui.callbacks.listProjects;
            if (typeof load !== 'function') {
                list.append(el('div', {class: 'gmw-hint', text: '当前宿主不支持列出作品里的文件。'}));
                return node;
            }
            list.append(el('div', {class: 'gmw-hint', text: '读取中…'}));
            Promise.resolve(load()).then(items => {
                list.replaceChildren();
                if (!items || !items.length) {
                    list.append(el('div', {class: 'gmw-hint', text: '还没保存过。去「工程」页点「保存」就会出现在这里。'}));
                    return;
                }
                items.forEach(item => {
                    list.append(el('div', {class: 'gmw-song'}, [
                        el('span', {class: 'gmw-grow', text: item.name}),
                        el('span', {class: 'gmw-dim', text: item.size ? Math.max(1, Math.round(item.size / 1024)) + ' KB' : ''}),
                        el('button', {text: '打开', onclick: () => ui.callProject(item.id)})
                    ]));
                });
            }).catch(error => {
                list.replaceChildren(el('div', {class: 'gmw-hint', text: '读取失败：' + ((error && error.message) || error)}));
            });
            return node;
        }

        if (tab === 'shop') return node;

        if (tab === 'about') {
            const APP = {
                name: 'Gandi3 Music Editor Plus',
                author: 'FishishOuO',
                kernel: 'YFmEditor 2.9.4(timestamp)26122609:13:01',
                version: '1.0.3'
            };
            const info = (label, value) => el('div', {class: 'gmw-info-row'}, [
                el('span', {text: label}), el('b', {text: value})
            ]);
            const linkBtn = (label, url) => el('button', {
                class: 'gmw-about-link',
                text: label,
                onclick: () => {
                    if (!url) { ui.flash('还没放链接'); return; }
                    if (typeof window.open === 'function') window.open(url, '_blank', 'noopener');
                }
            });
            node.append(
                el('div', {class: 'gmw-about-title', text: 'Gandi3 mEP'}),
                el('div', {class: 'gmw-row', style: 'flex-wrap:wrap'}, [
                    el('button', {text: '重新打开教程', onclick: () => {
                        if (!ui.callbacks.openTutorial) return ui.flash('请在 Gandi3 音乐编辑器Plus 中打开教程');
                        ui.closeDrawers();
                        ui.callbacks.openTutorial();
                    }}),
                    el('button', {text: '阿鱼阿音教编曲 高级课程', onclick: () => ui.flash('高级课程还没做完')})
                ]),
                el('div', {text: '用多条轨道叠出一首歌：在钢琴卷帘写旋律，给鼓组排节奏，也可以导入音频，用 FX 和自动化调整音色。'}),
                el('div', {text: '选中钢琴轨，点编曲区空白处的 +Clip。点乐段选「编辑」，在网格上点按写音符。按播放试听，在「工程」里保存，或用「另存」导出。'}),
                el('div', {class: 'gmw-hint', text: 'Alpha 测试版 · 功能仍在调整。重要作品请另存 ZIP 备份，套用模板前先保存当前工程。'}),
                el('div', {class: 'gmw-hint', text: '更好的 Gandi3 音乐编辑器'}),
                el('div', {class: 'gmw-info', style: 'margin-top:8px'}, [
                    info('名字', APP.name),
                    info('作者', APP.author),
                    info('内核版本', APP.kernel),
                    info('版本', APP.version)
                ]),
                el('div', {class: 'gmw-about-links'}, [
                    linkBtn('GitHub ↗', 'https://github.com/Yushifishish/GANDI3-music-Editor-PLUS'),
                    linkBtn('FishishOuO ↗', 'https://www.ccw.site/student/67baf2bb3778fc282d62c9e8'),
                    linkBtn('YFmEditor ↗', 'https://fmgb.yushifishish.dpdns.org/yfme')
                ])
            );
            return node;
        }

        const saveAsButton = el('button', {text: '另存', onclick: () => ui.showMenu(saveAsButton, [
            {label: '导出 ZIP', action: () => ui.exportZip()},
            {label: '导出 WAV', action: () => ui.call('exportWav')},
            {label: '导出 MIDI', action: () => ui.call('exportMidi')},
            {label: '导出分轨（WAV）', action: () => ui.call('exportStems')}
        ])});
        const importButton = el('button', {text: '导入', onclick: () => ui.showMenu(importButton, [
            {label: '导入 ZIP', action: () => ui.openZipPicker()},
            {label: '导入 MIDI', action: () => ui.call('importMidi')},
            {label: '导入工程 JSON', action: () => ui.call('openProject')}
        ])});
        node.append(el('div', {class: 'gmw-grid3'}, [
            el('button', {class: 'primary', text: '保存', onclick: () => ui.call('saveProject')}),
            saveAsButton,
            importButton
        ]));

        const seconds = Core.beatToTime(Model.totalBeats(project), project.bpm);
        const lastSavedEl = el('b', {class: 'gmw-last-saved', text: fmtDate(project.lastSavedAt)});
        ui.lastSavedEl = lastSavedEl;
        const info = el('div', {class: 'gmw-info'}, [
            ['时长', Core.formatDuration(seconds) + ' · ' + project.bars + ' 小节'],
            ['创建', fmtDate(project.createdAt)],
            ['上次保存', lastSavedEl],
            ['本次编辑', Math.max(1, Math.round((Date.now() - ui.startedAt) / 60000)) + ' 分钟'],
            ['音符', String(project.tracks.reduce((sum, track) => sum + track.notes.length, 0))],
            ['轨道', String(project.tracks.length)]
        ].map(row => el('div', {class: 'gmw-info-row'}, [
            el('span', {text: row[0]}),
            typeof row[1] === 'string' ? el('b', {text: row[1]}) : row[1]
        ])));
        node.append(el('div', {class: 'gmw-drawer-sub', text: '工程信息'}), info);

        const bpmRow = el('div', {class: 'gmw-tempo'}, [
            el('button', {html: '<span class="gmw-ico minus"></span>', title: '减 1 BPM', onclick: () => ui.nudgeBpm(-1)}),
            el('div', {class: 'gmw-tempo-val'}, [
                el('b', {text: String(project.bpm)}),
                el('span', {text: 'BPM'})
            ]),
            el('button', {html: '<span class="gmw-ico plus"></span>', title: '加 1 BPM', onclick: () => ui.nudgeBpm(1)})
        ]);
        node.append(el('div', {class: 'gmw-drawer-sub', text: '速度'}), bpmRow);

        const meterSelect = el('select', {onchange: event => ui.setBeatsPerBar(Number(event.target.value))});
        [2, 3, 4, 5, 6, 7, 12].forEach(beats => {
            meterSelect.append(option(beats, beats + ' 拍 / 小节', beats === project.beatsPerBar));
        });
        node.append(el('div', {class: 'gmw-row'}, [el('label', {text: '拍号'}), meterSelect]));

        const templateRow = el('div', {class: 'gmw-grid2'}, Object.keys(Model.TEMPLATES).map(key =>
            el('button', {text: Model.TEMPLATES[key].name, onclick: () => ui.applyTemplate(key)})
        ));
        node.append(el('div', {class: 'gmw-drawer-sub', text: '模板'}), templateRow);

        const titleInput = el('input', {class: 'gmw-text', value: project.title, maxlength: '60', onchange: event => {
            project.title = event.target.value.slice(0, 60) || '未命名工程';
            ui.commit();
            ui.refreshTop();
        }});
        const authorInput = el('input', {class: 'gmw-text', value: project.author, maxlength: '40', onchange: event => {
            project.author = event.target.value.slice(0, 40);
            ui.commit();
        }});
        node.append(el('div', {class: 'gmw-drawer-sub', text: '元数据'}), el('div', {class: 'gmw-field'}, [
            el('label', {text: '标题'}), titleInput
        ]), el('div', {class: 'gmw-field'}, [
            el('label', {text: '作者'}), authorInput
        ]));

        node.append(el('div', {class: 'gmw-drawer-sub', text: '另存 / 导入'}));
        const bottomSaveAs = el('button', {text: '另存 ▾', onclick: () => ui.showMenu(bottomSaveAs, [
            {label: '导出 ZIP', action: () => ui.exportZip()},
            {label: '导出 WAV', action: () => ui.call('exportWav')},
            {label: '导出 MIDI', action: () => ui.call('exportMidi')},
            {label: '导出分轨（WAV）', action: () => ui.call('exportStems')}
        ])});
        const bottomImport = el('button', {text: '导入 ▾', onclick: () => ui.showMenu(bottomImport, [
            {label: '导入 ZIP', action: () => ui.openZipPicker()},
            {label: '导入 MIDI', action: () => ui.call('importMidi')},
            {label: '导入工程 JSON', action: () => ui.call('openProject')}
        ])});
        node.append(el('div', {class: 'gmw-grid2'}, [
            bottomSaveAs,
            bottomImport,
            el('button', {text: '保存到作品', onclick: () => ui.call('saveProject')})
        ]));
        node.append(el('div', {class: 'gmw-grid2'}, [
            el('button', {text: '清空音符', onclick: () => {
                project.tracks.forEach(track => { track.notes = []; });
                ui.commit();
                ui.refreshAll();
                ui.flash('音符已清空，轨道还在');
            }}),
            el('button', {text: '新建工程', onclick: () => {
                if (!window.confirm('新建会丢掉当前工程，继续？')) return;
                ui.setProject(Model.createProject({bars: 8}));
                ui.flash('新工程已建好');
            }})
        ]));
        const rangeBox = el('input', {type: 'checkbox'});
        rangeBox.checked = !!ui.state.exportRange;
        rangeBox.addEventListener('change', () => {
            ui.state.exportRange = rangeBox.checked;
            ui.flash(rangeBox.checked ? '导出范围：只导循环区' : '导出范围：整首');
        });
        node.append(el('div', {class: 'gmw-row'}, [
            el('span', {class: 'gmw-grow', text: '只导出循环区'}), rangeBox
        ]));
        node.append(el('div', {class: 'gmw-grid2'}, [
            el('button', {text: '导入音频到当前轨', onclick: () => ui.importAudio()})
        ]));
        node.append(el('div', {class: 'gmw-hint', text: '导出的 WAV 会作为声音素材加进当前角色；MIDI 可以用 Gandi 的「导入 MIDI」继续编曲。'}));
        return node;
    };


    const buildTools = ui => {
        const project = ui.state.project;
        const node = el('div', {class: 'gmw-drawer-body'});

        const progSelect = el('select');
        Theory.PROGRESSIONS.forEach(prog => progSelect.append(option(prog.id, prog.name, prog.id === (ui.state.progId || 'pop'))));
        ui.progSelect = progSelect;

        const rootSelect = el('select');
        Core.NOTE_NAMES.forEach((name, index) => rootSelect.append(option(index, name, index === project.key.root)));
        const modeSelect = el('select');
        Object.keys(Theory.SCALES).forEach(id => modeSelect.append(option(id, Theory.SCALES[id].name, id === project.key.mode)));

        const rhythmSelect = el('select');
        [['sustain', '柱式长音'], ['half', '二分'], ['quarter', '四分'], ['arp', '琶音']].forEach(pair => {
            rhythmSelect.append(option(pair[0], pair[1], pair[0] === 'sustain'));
        });
        const arpSelect = el('select');
        [['up', '上行'], ['down', '下行']].forEach(pair => arpSelect.append(option(pair[0], pair[1], pair[0] === 'up')));
        const drumSelect = el('select');
        Object.keys(Model.DRUM_STYLES).forEach(id => drumSelect.append(option(id, Model.DRUM_STYLES[id].name, id === 'pop')));
        const bassSelect = el('select');
        Object.keys(Model.BASS_STYLES).forEach(id => bassSelect.append(option(id, id, id === 'eighths')));
        const fillBox = el('input', {type: 'checkbox'});

        const applyKey = () => {
            project.key.root = Number(rootSelect.value);
            project.key.mode = modeSelect.value;
            ui.commit();
            ui.refreshAll();
        };
        rootSelect.addEventListener('change', applyKey);
        modeSelect.addEventListener('change', applyKey);

        const gen = kind => {
            ui.state.progId = progSelect.value;
            let notes = null;
            let name = '';
            let inst = 'piano';
            if (kind === 'chords') {
                notes = Model.genChords(project, {progId: progSelect.value, rhythm: rhythmSelect.value, arp: arpSelect.value, octave: 4});
                name = '和弦'; inst = 'pad';
            } else if (kind === 'drums') {
                notes = Model.genDrums(project, {style: drumSelect.value, fill: fillBox.checked});
                name = '鼓组'; inst = 'kit';
            } else if (kind === 'bass') {
                notes = Model.genBass(project, {progId: progSelect.value, style: bassSelect.value});
                name = '贝斯'; inst = 'bass';
            } else if (kind === 'melody') {
                notes = Model.genMelody(project, {});
                name = '旋律'; inst = 'lead';
            }
            if (!notes) return;
            const track = Model.writeGenerated(project, name, inst, notes, {color: Model.COLORS[project.tracks.length % Model.COLORS.length]});
            ui.state.activeTrackId = track.id;
            ui.commit();
            ui.refreshAll();
            ui.flash('已生成「' + name + '」，' + notes.length + ' 个音');
        };

        const ghostBox = el('input', {type: 'checkbox'});
        ghostBox.checked = ui.state.ghost !== false;
        ghostBox.addEventListener('change', () => {
            ui.state.ghost = ghostBox.checked;
            ui.roll.render();
        });

        const metroBox = el('input', {type: 'checkbox'});
        metroBox.checked = !!ui.metronomeOn;
        metroBox.addEventListener('change', () => {
            ui.toggleMetronome();
            metroBox.checked = !!ui.metronomeOn;
        });

        const genBody = el('div', {class: 'gmw-sec-body'}, [
            el('div', {class: 'gmw-row'}, [el('label', {text: '调'}), rootSelect, modeSelect]),
            el('div', {class: 'gmw-row'}, [el('label', {text: '进行'}), progSelect]),
            el('div', {class: 'gmw-row'}, [el('label', {text: '和弦'}), rhythmSelect, arpSelect]),
            el('div', {class: 'gmw-row'}, [el('label', {text: '鼓组'}), drumSelect, fillBox, el('span', {class: 'gmw-dim', text: '加花'})]),
            el('div', {class: 'gmw-row'}, [el('label', {text: '贝斯'}), bassSelect]),
            el('div', {class: 'gmw-grid2'}, [
                el('button', {text: '生成和弦', onclick: () => gen('chords')}),
                el('button', {text: '生成鼓组', onclick: () => gen('drums')}),
                el('button', {text: '生成贝斯', onclick: () => gen('bass')}),
                el('button', {text: '生成旋律', onclick: () => gen('melody')})
            ]),
            el('button', {class: 'primary', text: '一键生成伴奏', onclick: () => {
                gen('chords'); gen('drums'); gen('bass');
                ui.commit();
                ui.refreshAll();
            }})
        ]);
        node.append(section('生成器', genBody, true));

        const strength = el('input', {type: 'range', min: '0', max: '100', step: '5', value: '100'});
        const strengthLabel = el('span', {class: 'gmw-val', text: '100%'});
        strength.addEventListener('input', () => { strengthLabel.textContent = strength.value + '%'; });
        const swing = el('input', {type: 'range', min: '0', max: '70', step: '5', value: '20'});
        const swingLabel = el('span', {class: 'gmw-val', text: '20%'});
        swing.addEventListener('input', () => { swingLabel.textContent = swing.value + '%'; });

        const runOnSelection = fn => {
            const list = ui.roll.selectedNotes().map(item => item.note);
            if (!list.length) {
                ui.flash('先在卷帘里选中音符（框选或 Ctrl+A）');
                return;
            }
            fn(list);
            ui.commit();
            ui.roll.render();
            ui.roll.renderVelocity();
        };

        node.append(section('采样与输入', el('div', {class: 'gmw-sec-body'}, [
            el('button', {text: '导入音频到当前轨道', onclick: () => ui.importAudio()}),
            el('div', {class: 'gmw-hint', text: 'wav / mp3 / ogg：解码成音频片段，放在播放头，拖右边缘改长度'}),
            el('button', {text: '连接 MIDI 键盘', onclick: () => ui.connectMidi()}),
            el('div', {class: 'gmw-hint', text: ui.state.midiStatus ? '已连接：' + ui.state.midiStatus : '需要浏览器支持 Web MIDI'})
        ]), false));

        node.append(section('卷帘', el('div', {class: 'gmw-sec-body'}, [
            el('div', {class: 'gmw-row'}, [el('span', {class: 'gmw-grow', text: '显示其它轨道的幽灵音符'}), ghostBox])
        ]), false));

        node.append(section('走带', el('div', {class: 'gmw-sec-body'}, [
            el('div', {class: 'gmw-row'}, [el('span', {class: 'gmw-grow', text: '节拍器'}), metroBox]),
            el('div', {class: 'gmw-hint', text: '录音：点走带栏的 REC，播着的时候按底部钢琴，音会录进当前轨道。'})
        ]), false));

        node.append(section('编辑', el('div', {class: 'gmw-sec-body'}, [
            el('div', {class: 'gmw-grid2'}, [ui.undoBtn, ui.redoBtn]),
            el('div', {class: 'gmw-row'}, [el('label', {text: '量化'}), strength, strengthLabel]),
            el('div', {class: 'gmw-grid2'}, [
                el('button', {text: '量化选中', onclick: () => runOnSelection(list => Model.quantizeNotes(list, ui.state.snap || 0.25, Number(strength.value) / 100))}),
                el('button', {text: '量化整轨', onclick: () => {
                    const track = ui.activeTrack();
                    if (!track) return;
                    Model.quantizeNotes(track.notes, ui.state.snap || 0.25, Number(strength.value) / 100);
                    ui.commit(); ui.refreshAll();
                }})
            ]),
            el('div', {class: 'gmw-row'}, [el('label', {text: '摇摆'}), swing, swingLabel]),
            el('div', {class: 'gmw-grid2'}, [
                el('button', {text: '应用摇摆', onclick: () => runOnSelection(list => Model.swingNotes(list, 1, Number(swing.value) / 100))}),
                el('button', {text: '连奏', onclick: () => runOnSelection(list => Model.legatoNotes(list, 0.95))})
            ]),
            el('div', {class: 'gmw-grid3'}, [
                el('button', {text: '移调 +1', onclick: () => runOnSelection(list => Model.transposeNotes(list, 1))}),
                el('button', {text: '移调 -1', onclick: () => runOnSelection(list => Model.transposeNotes(list, -1))}),
                el('button', {text: '八度 +', onclick: () => runOnSelection(list => Model.transposeNotes(list, 12))}),
                el('button', {text: '八度 -', onclick: () => runOnSelection(list => Model.transposeNotes(list, -12))}),
                el('button', {text: '人性化', onclick: () => runOnSelection(list => Model.humanizeNotes(list, 0.025, 0.1, Core.mulberry32(7)))}),
                el('button', {text: '去重音', onclick: () => {
                    const track = ui.activeTrack();
                    if (!track) return;
                    track.notes = Model.removeDuplicates(track.notes);
                    ui.commit(); ui.refreshAll();
                }})
            ]),
            el('div', {class: 'gmw-grid2'}, [
                el('button', {text: '吸附到音阶', onclick: () => runOnSelection(list => Model.snapNotesToScale(list, project.key.root, project.key.mode))}),
                el('button', {text: '复制到下一小节', onclick: () => ui.copyToNextBar()})
            ]),
            el('div', {class: 'gmw-grid3'}, [
                el('button', {text: '插入 1 小节', onclick: () => ui.insertBars(1)}),
                el('button', {text: '删除 1 小节', onclick: () => ui.deleteBars(1)}),
                el('button', {text: '在播放头拆分', onclick: () => ui.splitAtPlayhead()})
            ]),
            el('div', {class: 'gmw-grid2'}, [
                el('button', {text: '删除选中的音频片段', onclick: () => ui.deleteSelectedAudio()}),
                el('button', {text: '清空自动化', onclick: () => ui.clearAllAutomation()})
            ])
        ]), false));

        const chordGrid = el('div', {class: 'gmw-chords'});
        const chordHint = el('div', {class: 'gmw-hint', text: ''});
        const sevenths = el('input', {type: 'checkbox'});
        const renderChords = () => {
            chordGrid.replaceChildren();
            const current = ui.state.project;
            [0, 1, 2, 3, 4, 5, 6].forEach(degree => {
                const chord = Theory.triad(current.key.root, current.key.mode, degree);
                chordGrid.append(el('button', {
                    text: chord.roman,
                    title: Theory.chordName(chord.rootPc, chord.type),
                    onclick: () => ui.insertChord(chord, sevenths.checked)
                }));
            });
            const prog = Theory.buildProgression(current.key.root, current.key.mode, [0, 4, 5, 3], {});
            chordHint.textContent = Core.NOTE_NAMES[current.key.root] + ' ' +
                Theory.SCALES[current.key.mode].name + '：' + prog.map(c => c.name).join(' / ');
        };
        ui.chordRender = renderChords;
        renderChords();

        node.append(section('和弦助手', el('div', {class: 'gmw-sec-body'}, [
            chordGrid, chordHint,
            el('div', {class: 'gmw-row'}, [el('span', {class: 'gmw-dim', text: '七和弦'}), sevenths]),
            el('div', {class: 'gmw-grid2'}, [
                el('button', {text: '插入 4 小节进行', onclick: () => ui.insertProgression()}),
                el('button', {text: '整段吸到调内', onclick: () => ui.snapToKey()})
            ])
        ]), false));

        return node;
    };

    return {buildFx, buildProject, buildTools, section, fmtDate};
})();


/* GMW · 界面外壳：移动端编曲软件式布局（顶部菜单 / 左侧通道条 / 中间视图 / 右侧 FX / 底部钢琴） */
const UI = (() => {
    const GRID_OPTIONS = [
        {value: 1, label: '1/4'},
        {value: 0.5, label: '1/8'},
        {value: 0.25, label: '1/16'},
        {value: 1 / 3, label: '1/12'},
        {value: 1 / 6, label: '1/24'},
        {value: 0.125, label: '1/32'}
    ];

    const BARS_ICON = '<svg viewBox="0 0 16 16" width="15" height="15" fill="currentColor">' +
        '<rect x="1" y="9" width="2.4" height="6" rx="1"/><rect x="5" y="5" width="2.4" height="10" rx="1"/>' +
        '<rect x="9" y="7" width="2.4" height="8" rx="1"/><rect x="13" y="2" width="2.4" height="13" rx="1"/></svg>';

    const GRID_ICON = '<svg viewBox="0 0 16 16" width="15" height="15" fill="currentColor">' +
        '<rect x="1" y="2" width="4" height="4" rx="1"/><rect x="6" y="2" width="4" height="4" rx="1"/>' +
        '<rect x="11" y="2" width="4" height="4" rx="1"/><rect x="1" y="9" width="4" height="4" rx="1"/>' +
        '<rect x="6" y="9" width="4" height="4" rx="1"/><rect x="11" y="9" width="4" height="4" rx="1"/></svg>';

    const KEYS_ICON = '<svg viewBox="0 0 16 16" width="15" height="15" fill="currentColor">' +
        '<rect x="1" y="2" width="2.6" height="12" rx="1"/><rect x="5" y="2" width="2.6" height="12" rx="1"/>' +
        '<rect x="9" y="2" width="2.6" height="12" rx="1"/><rect x="13" y="2" width="2.6" height="12" rx="1"/></svg>';

    const AUDIO_ICON = '<svg viewBox="0 0 16 16" width="15" height="15" fill="currentColor">' +
        '<rect x="1" y="7" width="2" height="2" rx="1"/><rect x="4" y="4" width="2" height="8" rx="1"/>' +
        '<rect x="7" y="2" width="2" height="12" rx="1"/><rect x="10" y="5" width="2" height="7" rx="1"/>' +
        '<rect x="13" y="7" width="2" height="2" rx="1"/></svg>';

    const FX_ICON = '<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.4">' +
        '<path d="M3 2v12M8 2v12M13 2v12"/><circle cx="3" cy="6" r="1.6" fill="currentColor"/>' +
        '<circle cx="8" cy="10" r="1.6" fill="currentColor"/><circle cx="13" cy="5" r="1.6" fill="currentColor"/></svg>';

    const iconFor = (id, type) => {
        if (type === 'effect') return FX_ICON;
        if (type === 'audio') return AUDIO_ICON;
        const inst = Engine.instOf(id);
        if (inst.kind === 'kit') return GRID_ICON;
        if (['piano', 'epiano', 'organ', 'bell'].indexOf(id) >= 0) return KEYS_ICON;
        return BARS_ICON;
    };

    const AUDIO_EXTENSIONS = ['wav', 'mp3', 'ogg', 'flac', 'm4a', 'aac', 'opus', 'webm'];
    const isAudioExtension = name => {
        const match = /\.([a-z0-9]+)$/i.exec(String(name || ''));
        return !!match && AUDIO_EXTENSIONS.indexOf(match[1].toLowerCase()) >= 0;
    };
    const pickAudioFile = () => new Promise(resolve => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = 'audio/*,.wav,.mp3,.ogg,.flac,.m4a';
        input.style.display = 'none';
        document.body.append(input);
        input.addEventListener('change', () => {
            const file = input.files && input.files[0];
            input.remove();
            resolve(file || null);
        });
        input.click();
    });

    class Workshop {
        constructor(options) {
            const opts = options || {};
            this.host = opts.host;
            this.editor = opts.editor || null;
            this.callbacks = opts.callbacks || {};
            this.autoSave = opts.autoSave || (() => {});
            this.windowParts = new Map();
            this.startedAt = Date.now();
            this.sampleRate = 44100;

            this.state = {
                project: opts.project || Model.demoProject(),
                selection: [],
                clipboard: [],
                activeTrackId: null,
                view: 'arrange',
                tool: 'select',
                snap: 0.25,
                snapOn: true,
                zoom: 1,
                aZoom: 1,
                noteH: 14,
                scrollBeat: 0,
                aScrollBeat: 0,
                aScrollY: 0,
                topPitch: 96,
                playhead: 0,
                loop: {on: false, start: 0, end: 0},
                keyHighlight: true,
                ghost: true,
                follow: true,
                colors: Widgets.DARK,
                keysOn: false,
                keysH: 160,
                rowH: 54,
                clipboardClip: null,
                clipboardTime: null,
                dockOpen: true,
                dockKind: 'piano',
                keysOctave: 48,
                clipSel: null,
                masterSelected: false,
                autoEdit: null,
                autoTrackId: null,
                exportRange: false,
                midiStatus: '',
                audioSel: null,
                audioEdit: null,
                audioZoom: 1,
                audioScroll: 0,
                volumeEdit: null,
                volumeZoom: 1,
                volumeCenter: 0,
                volumePoints: [],
                stripsExpanded: true,
                stripsUserToggled: false,
                recording: false,
                progId: 'pop'
            };
            this.state.activeTrackId = (this.state.project.tracks[0] && this.state.project.tracks[0].id) || null;
            this.state.loop = {on: false, start: 0, end: Model.totalBeats(this.state.project)};

            this.history = new Model.History(90);
            this.history.reset(this.state.project);
            this.engine = new Engine.MusicEngine();
            this.playing = false;
            this.playRequest = 0;
            this.raf = null;
            this.lastFrame = 0;
            this.metronomeOn = false;
            this.drawers = {fx: false, project: false, tools: false};
            this.projectTab = 'project';
            this.meters = new Map();
            this.meterTimer = null;

            this.injectStyle();
            this.build();
            this.bind();
            this.refreshAll();
            this.startMeters();
        }


        injectStyle() {
            let style = document.getElementById('gmw-style');
            if (!style) {
                style = document.createElement('style');
                style.id = 'gmw-style';
                document.head.append(style);
            }
            style.textContent = `
.gmw { position:relative; display:flex; flex-direction:column; height:100%; min-height:360px; overflow:hidden;
  font:12px/1.35 system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;
  background:var(--gmw-panel); color:var(--gmw-text); user-select:none; -webkit-user-select:none; }
.gmw * { box-sizing:border-box; }
.gmw [hidden] { display:none !important; }
.gmw button, .gmw input, .gmw select { font:inherit; color:inherit; }
.gmw button { background:var(--gmw-btn); border:1px solid var(--gmw-line); border-radius:7px; padding:5px 9px; cursor:pointer; line-height:1.2; }
.gmw button:hover { border-color:var(--gmw-accent); }
.gmw button.on { background:var(--gmw-accent); color:#08121f; border-color:transparent; font-weight:600; }
.gmw button.primary { background:var(--gmw-accent); color:#08121f; border-color:transparent; font-weight:600; }
.gmw button:disabled { opacity:.35; cursor:default; }
.gmw input, .gmw select { background:var(--gmw-input); border:1px solid var(--gmw-line); border-radius:6px; padding:4px 6px; }
.gmw input[type=range] { accent-color:var(--gmw-accent); padding:0; height:18px; }
.gmw .gmw-grow { flex:1; }
.gmw .gmw-dim { color:var(--gmw-dim); }

.gmw-top { display:flex; align-items:center; gap:8px; padding:6px 8px; border-bottom:1px solid var(--gmw-line); flex:none; }
.gmw-project-btn { display:flex; align-items:center; gap:5px; }
.gmw-title { flex:1; min-width:0; font-weight:600; font-size:13px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.gmw-counter { font-size:10px; color:var(--gmw-dim); white-space:nowrap; font-variant-numeric:tabular-nums; }
.gmw-seg { display:flex; border:1px solid var(--gmw-line); border-radius:8px; overflow:hidden; }
.gmw-seg button { border:none; border-radius:0; padding:5px 10px; background:transparent; }
.gmw-seg button.on { background:var(--gmw-accent); color:#08121f; }

.gmw-body { display:flex; flex:1; min-height:0; }
.gmw.gmw-part { min-height:0; overflow:auto; }
.gmw-part .gmw-dock { flex:1; min-height:0; }
.gmw-part .gmw-dock > :not(.gmw-transport) { flex:1; min-height:0; }
.gmw-part .gmw-menu { bottom:4px; max-height:calc(100% - 8px); overflow:auto; }
.gmw-part .gmw-drawer-body > * { flex-shrink:0; }
.gmw-dock { display:flex; flex-direction:column; flex:none; width:100%; min-width:0; }
.gmw-pads { flex:none; width:100%; overflow:auto; background:var(--gmw-keyboard); border-top:1px solid var(--gmw-line); }
.gmw-pad-grid { display:grid; grid-template-columns:repeat(4,1fr); gap:6px; padding:8px; }
.gmw-pad { min-height:62px; border-radius:10px; background:var(--gmw-btn); border:1px solid var(--gmw-line); display:flex; align-items:center; justify-content:center; font-size:11px; color:var(--gmw-text); }
.gmw-pad.on { background:var(--gmw-accent); color:#08121f; }
.gmw-pad.dragging { opacity:.45; }
.gmw-pad-name { pointer-events:none; }
.gmw-strip-sub-name { font-size:10px; color:var(--gmw-dim); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; flex:1; }
.gmw-strip-warn { color:#ffd166; font-size:9px; white-space:nowrap; }
.gmw button.gmw-strip-error { border:0; background:transparent; color:#ff3b3b; font-size:9px; font-weight:700; padding:0 2px; white-space:nowrap; cursor:pointer; }
.gmw-mixer { position:absolute; inset:0; overflow:auto; background:var(--gmw-panel); }
.gmw-audio-edit, .gmw-volume-edit { display:flex; min-height:0; background:var(--gmw-panel); }
.gmw-volume-edit { position:relative; }
.gmw-volume-close { position:absolute; left:8px; top:8px; z-index:3; }
.gmw-audio-edit-canvas { display:block; margin:0; flex:0 0 auto; background:rgba(0,0,0,.12); touch-action:none; }
.gmw-audio-menu { position:absolute; top:0; right:0; bottom:0; width:200px; padding:12px; display:flex; flex-direction:column; gap:12px; background:var(--gmw-panel); border-left:1px solid var(--gmw-line); overflow:auto; }
.gmw-audio-menu-head { display:flex; align-items:center; justify-content:space-between; gap:8px; }
.gmw-audio-control { display:flex; flex-direction:column; gap:6px; }
.gmw-audio-control label { display:flex; justify-content:space-between; gap:8px; font-size:11px; color:var(--gmw-dim); }
.gmw-audio-control input[type=range] { width:100%; accent-color:var(--gmw-accent); }
.gmw-audio-toggle { flex-direction:row; align-items:center; justify-content:space-between; }
.gmw-audio-value { color:var(--gmw-text); }
.gmw-audio-kv { font-size:11px; color:var(--gmw-dim); line-height:1.5; }
.gmw-volume-zoom-btns { display:flex; gap:6px; }
.gmw-volume-zoom-btns .gmw-mini { flex:1; }
.gmw-audio-dock { padding:8px 10px; display:flex; flex-direction:column; gap:6px; background:var(--gmw-panel); }
.gmw-audio-head { display:flex; justify-content:space-between; align-items:center; }
.gmw-audio-clips { display:flex; gap:6px; flex-wrap:wrap; overflow:auto; }
.gmw-audio-clip { font-size:11px; padding:5px 8px; }
.gmw-player { position:relative; height:100%; overflow:hidden; }
.gmw-player-preview { position:absolute; left:50%; top:0; width:50%; height:100%; z-index:0; }
.gmw-player-left { position:relative; z-index:2; width:50%; height:100%; padding:24px 20px; background:var(--gmw-panel); display:flex; flex-direction:column; gap:18px; min-width:0; overflow:hidden; }
.gmw-player-fade { position:absolute; z-index:1; top:0; bottom:0; left:50%; width:25%; background:linear-gradient(to right, var(--gmw-panel), transparent); pointer-events:none; }
.gmw-player-head { display:flex; flex-direction:column; align-items:flex-start; gap:4px; }
.gmw-player-title { font-size:24px; font-weight:700; text-align:left; }
.gmw-player-artist { color:var(--gmw-dim); font-size:13px; text-align:left; }
.gmw-player-lyrics { flex:1; min-height:0; overflow-y:auto; text-align:left; color:var(--gmw-dim); padding:8px 0; line-height:1.9; }

.gmw-mix-strips { display:flex; align-items:stretch; gap:1px; height:100%; min-height:260px; }
.gmw-mix-strip { width:74px; flex:none; display:flex; flex-direction:column; align-items:center; gap:6px; padding:8px 2px; border-right:1px solid var(--gmw-line); }
.gmw-mix-strip.active { background:var(--gmw-input); }
.gmw-mix-strip.master .gmw-mix-name { color:var(--gmw-accent); font-weight:600; }
.gmw-mix-name { font-size:9px; color:var(--gmw-dim); max-width:100%; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.gmw-mix-body { flex:1; min-height:0; width:100%; display:flex; align-items:stretch; justify-content:center; gap:4px; }
.gmw-mix-meter { width:8px; height:100%; background:var(--gmw-btn); border-radius:4px; position:relative; overflow:hidden; }
.gmw-mix-meter i { position:absolute; left:0; right:0; bottom:0; height:0; background:linear-gradient(0deg,var(--gmw-accent),#ffd166); }
.gmw-fader-wrap { flex:1; min-height:80px; display:flex; align-items:center; justify-content:center; width:36px; }
.gmw-fader { width:180px; height:24px; transform:rotate(-90deg); transform-origin:center center; accent-color:var(--gmw-accent); }
.gmw-mix-pan { width:54px; accent-color:var(--gmw-accent); }
.gmw-mix-buttons { display:flex; align-items:center; gap:4px; }
.gmw-mix-icon { opacity:.9; padding-bottom:2px; }
.gmw-switch { width:28px; height:16px; border-radius:8px!important; background:var(--gmw-line); border:none; position:relative; padding:0!important; flex:none; }
.gmw-switch::after { content:''; position:absolute; left:2px; top:2px; width:12px; height:12px; border-radius:50%; background:var(--gmw-text); transition:left .12s ease; }
.gmw-switch.on { background:var(--gmw-accent); }
.gmw-switch.on::after { left:14px; background:#08121f; }
.gmw-strips { width:min(360px, 62%); flex:none; min-height:0; display:flex; flex-direction:column; border-right:1px solid var(--gmw-line); background:var(--gmw-panel); transition:width .12s ease; }
.gmw-strips.collapsed { width:46px; }
.gmw-strips.collapsed .gmw-strip { justify-content:center; padding:0 2px; }
.gmw-strips.collapsed .gmw-strip-detail { display:none; }
.gmw-strips.collapsed .gmw-strips-head { justify-content:center; padding:0; }
.gmw-clip-menu.wide { min-width: 170px; }
.gmw-viz-layer { position:absolute; inset:0 0 72px 0; z-index:30; background:rgba(0,0,0,.22); }
.gmw-viz-palette { position:absolute; left:8px; top:8px; bottom:8px; width:150px; display:flex; flex-direction:column; gap:4px; padding:8px; background:var(--gmw-panel); border:1px solid var(--gmw-line); border-radius:10px; overflow:auto; }
.gmw-viz-palette.collapsed { width:auto; height:auto; bottom:auto; }
.gmw-viz-palette.collapsed .gmw-viz-item { display:none; }
.gmw-viz-head { display:flex; align-items:center; gap:6px; margin-bottom:4px; }
.gmw-viz-item { touch-action:none; text-align:left; padding:8px 10px; border:1px solid var(--gmw-line); border-radius:8px; background:var(--gmw-btn); color:var(--gmw-text); font-size:12px; cursor:grab; }
.gmw-viz-area { position:absolute; inset:0; pointer-events:none; }
.gmw-viz-widget { pointer-events:auto; }
.gmw-viz-widget { touch-action:none; position:absolute; width:200px; background:var(--gmw-panel); border:1px solid var(--gmw-line); border-radius:10px; box-shadow:0 8px 22px rgba(0,0,0,.35); overflow:hidden; }
.gmw-viz-widget-head { touch-action:none; display:flex; align-items:center; gap:4px; padding:4px 6px; background:var(--gmw-input); cursor:move; }
.gmw-viz-name { font-size:11px; }
.gmw-viz-body { padding:6px; display:flex; flex-direction:column; gap:4px; }
.gmw-viz-canvas { width:100%; height:44px; display:block; }
.gmw-viz-value { font-size:12px; color:var(--gmw-text); }
.gmw-viz-bar { height:6px; background:var(--gmw-btn); border-radius:3px; overflow:hidden; }
.gmw-viz-bar i { display:block; height:100%; width:0; background:var(--gmw-accent); }
.gmw-viz-foot { padding:4px 6px; border-top:1px solid var(--gmw-line); }
.gmw-viz-target { width:100%; }
.gmw-viz-curves { position:absolute; inset:0; pointer-events:none; }
.gmw-viz-curves path { fill:none; stroke:var(--gmw-accent); stroke-width:1.5; opacity:.55; stroke-dasharray:4 3; }
.gmw-viz-exit { position:absolute; right:10px; top:10px; padding:6px 10px; border-radius:8px; border:1px solid var(--gmw-line); background:var(--gmw-panel); color:var(--gmw-text); }
.gmw-viz-btn .gmw-transport-label { display:inline; }
.gmw-instrument-panel { position:absolute; inset:0; z-index:45; display:flex; flex-direction:column; background:var(--gmw-bg); }
.gmw-instrument-head { display:flex; align-items:center; gap:8px; padding:10px 12px; border-bottom:1px solid var(--gmw-line); }
.gmw-instrument-body { flex:1; min-height:0; display:flex; }
.gmw-instrument-cats { width:150px; flex:none; border-right:1px solid var(--gmw-line); overflow:auto; padding:6px; display:flex; flex-direction:column; gap:2px; }
.gmw-instrument-cat { text-align:left; padding:9px 10px; border:none; border-radius:8px; background:transparent; font-size:12px; color:var(--gmw-text); }
.gmw-instrument-cat.on { background:var(--gmw-input); color:var(--gmw-accent); }
.gmw-instrument-cat.disabled { opacity:.35; }
.gmw-instrument-list { flex:1; overflow:auto; padding:6px; display:flex; flex-direction:column; gap:2px; }
.gmw-instrument-item { text-align:left; padding:9px 12px; border:none; border-radius:8px; background:transparent; font-size:12px; color:var(--gmw-text); }
.gmw-instrument-item:hover { background:var(--gmw-input); }
.gmw-channel-settings { position:absolute; left:50%; top:60px; transform:translateX(-50%); z-index:42; width:min(300px, 86%); background:var(--gmw-panel); border:1px solid var(--gmw-line); border-radius:12px; padding:10px; box-shadow:0 14px 36px rgba(0,0,0,.45); display:flex; flex-direction:column; gap:8px; }
.gmw-swatches { display:flex; flex-wrap:wrap; gap:6px; }
.gmw-swatch { width:22px; height:22px; border-radius:50%; border:2px solid transparent; padding:0; }
.gmw-swatch.on { border-color:#fff; }
.gmw-color-input { width:100%; height:28px; padding:0; border:1px solid var(--gmw-line); border-radius:6px; background:transparent; }
.gmw-strip.alias { opacity:.82; background:var(--gmw-input); }
.gmw-strip.alias .gmw-strip-detail { justify-content:center; }
.gmw-track-marker { width:34px; flex:none; height:100%; display:flex; align-items:center; justify-content:center; }
.gmw-track-marker::before { content:''; width:0; height:0; border-top:5px solid transparent; border-bottom:5px solid transparent; border-left:7px solid var(--gmw-dim); opacity:.8; }
.gmw-add-track { display:flex; align-items:center; justify-content:center; width:100%; height:46px; margin-top:6px; background:transparent; border:1px dashed var(--gmw-line); border-radius:9px; color:var(--gmw-dim); }
.gmw-add-track:hover { color:var(--gmw-text); border-color:var(--gmw-accent); }
.gmw-strips-head { flex:none; height:22px; display:flex; align-items:center; gap:4px; padding:0 6px; border-bottom:1px solid var(--gmw-line); font-size:10px; color:var(--gmw-dim); }
.gmw-strips-title { flex:1; }
.gmw-strip-list { flex:1; min-height:0; overflow-y:auto; overflow-x:hidden; }
.gmw-strip { position:relative; display:flex; align-items:center; gap:5px; padding:3px 5px; border-bottom:1px solid var(--gmw-line); height:54px; overflow:hidden; }
.gmw-strip-icon { width:17px; height:17px; flex:none; display:flex; align-items:center; justify-content:center; opacity:.95; }
.gmw-strip-detail { flex:1; min-width:0; display:flex; flex-direction:column; gap:2px; }
.gmw-strip-detail .gmw-strip-top { display:flex; align-items:center; gap:3px; }
.gmw-strip-detail .gmw-strip-bottom { display:flex; align-items:center; gap:4px; }
.gmw-strip.active { background:var(--gmw-input); box-shadow:inset 3px 0 0 var(--gmw-accent); }
.gmw-strip-detail .name { flex:1; min-width:0; background:transparent; border:none; padding:1px 2px; font-size:11px; }
.gmw-strip-detail .name:focus { background:var(--gmw-input); outline:1px solid var(--gmw-accent); border-radius:4px; }
.gmw-solo { padding:1px 6px!important; border-radius:9px!important; font-size:9px!important; line-height:1.1; }
.gmw-knob.compact svg { width:20px; height:20px; }
.gmw-knob.compact { width:20px; }
.gmw-knob.compact .gmw-knob-val, .gmw-knob.compact .gmw-knob-lbl { display:none; }
.gmw-dot { width:7px; height:7px; border-radius:2px; flex:none; }
.gmw-mini { width:19px; height:19px; padding:0!important; display:flex; align-items:center; justify-content:center; font-size:10px; }

.gmw-ico { position:relative; display:inline-block; width:14px; height:14px; flex:none; vertical-align:-2px; margin-right:2px; }
.gmw-ico:only-child, .gmw-mini .gmw-ico { margin-right:0; }
.gmw-ico.minus::after { left:2px; top:6px; width:10px; height:2px; border-radius:1px; background:currentColor; }
.gmw-ico::before, .gmw-ico::after { content:''; position:absolute; }
.gmw-ico.menu::before { left:1px; right:1px; top:2px; height:2px; border-radius:1px; background:currentColor; box-shadow:0 4px 0 currentColor, 0 8px 0 currentColor; }
.gmw-ico.panel::before { left:1px; top:2px; width:11px; height:9px; border:1.6px solid currentColor; border-radius:2px; }
.gmw-ico.panel::after { left:5px; top:2px; width:1.6px; height:9px; background:currentColor; }
.gmw-ico.full::before { left:1px; top:1px; width:5px; height:5px; border:1.6px solid currentColor; border-right:none; border-bottom:none; border-radius:1px; }
.gmw-ico.full::after { right:1px; bottom:1px; width:5px; height:5px; border:1.6px solid currentColor; border-left:none; border-top:none; border-radius:1px; }
.gmw-ico.rec::before { left:2px; top:2px; width:9px; height:9px; border-radius:50%; background:#ff4d5e; }
.gmw-ico.rewind::before { left:2px; top:2px; width:2.6px; height:9px; border-radius:1px; background:currentColor; }
.gmw-ico.rewind::after { left:5px; top:2.5px; width:0; height:0; border-right:8px solid currentColor; border-top:4.5px solid transparent; border-bottom:4.5px solid transparent; }
.gmw-ico.play::before { left:4px; top:2px; width:0; height:0; border-left:9px solid currentColor; border-top:5.5px solid transparent; border-bottom:5.5px solid transparent; }
.gmw-ico.pause::before { left:3px; top:2px; width:3px; height:9px; border-radius:1px; background:currentColor; }
.gmw-ico.pause::after { right:3px; top:2px; width:3px; height:9px; border-radius:1px; background:currentColor; }
.gmw-ico.dots::before { left:2px; top:6px; width:2.6px; height:2.6px; border-radius:50%; background:currentColor; box-shadow:4px 0 0 currentColor, 8px 0 0 currentColor; }
.gmw-ico.close::before { left:6px; top:1px; width:2px; height:12px; border-radius:1px; background:currentColor; transform:rotate(45deg); }
.gmw-ico.close::after { left:6px; top:1px; width:2px; height:12px; border-radius:1px; background:currentColor; transform:rotate(-45deg); }
.gmw-ico.plus::before { left:6px; top:2px; width:2px; height:10px; border-radius:1px; background:currentColor; }
.gmw-ico.plus::after { left:2px; top:6px; width:10px; height:2px; border-radius:1px; background:currentColor; }
.gmw-ico.power::before { left:2px; top:4px; width:10px; height:8px; border:1.6px solid currentColor; border-top-color:transparent; border-radius:50%; }
.gmw-ico.power::after { left:6px; top:1px; width:2px; height:6px; border-radius:1px; background:currentColor; }
.gmw-ico.faders::before { left:2px; top:1px; width:2px; height:12px; border-radius:1px; background:currentColor; box-shadow:4px 0 0 currentColor, 8px 0 0 currentColor; }
.gmw-ico.faders::after { left:1px; top:4px; width:4px; height:2px; border-radius:1px; background:currentColor; box-shadow:4px 3px 0 currentColor, 8px -3px 0 currentColor; }
.gmw-ico.chev-l::before, .gmw-ico.chev-r::before { top:4px; width:5px; height:5px; border-left:1.8px solid currentColor; border-bottom:1.8px solid currentColor; }
.gmw-ico.faders::before { left:2px; top:1px; width:2px; height:12px; border-radius:1px; background:currentColor; box-shadow:4px 0 0 currentColor, 8px 0 0 currentColor; }
.gmw-ico.faders::after { left:1px; top:4px; width:4px; height:2px; border-radius:1px; background:currentColor; box-shadow:4px 3px 0 currentColor, 8px -3px 0 currentColor; }
.gmw-ico.chev-l::before { left:4px; transform:rotate(45deg); }
.gmw-ico.chev-r::before { right:4px; transform:rotate(-135deg); }
.gmw-mini.on { background:var(--gmw-accent)!important; color:#08121f!important; }
.gmw-strip-detail input[type=range] { flex:1 1 auto; min-width:0; height:14px; }
.gmw-strip-detail .gmw-mix-pan { flex:0 0 78px; }
.gmw-strip-detail input[type=range].gmw-strip-vol { flex:1 1 auto; min-width:150px; }
.gmw-meter { width:6px; height:26px; background:var(--gmw-btn); border-radius:3px; overflow:hidden; position:relative; flex:none; }
.gmw-meter i { position:absolute; left:0; right:0; bottom:0; height:0%; background:linear-gradient(0deg,var(--gmw-accent),#ffd166); }
.gmw-master .gmw-meter { width:8px; height:34px; }
.gmw-strips-foot { padding:4px 6px; }

.gmw-stage { display:flex; flex-direction:column; flex:1; min-width:0; min-height:0; }
.gmw-surface { position:relative; flex:1; min-height:0; overflow:hidden; }
.gmw-surface canvas { display:block; touch-action:none; }
.gmw-view { position:absolute; inset:0; }
.gmw-view[hidden] { display:none; }
.gmw-roll-close { position:absolute; right:10px; top:6px; z-index:16; width:30px; height:30px; padding:0; border-radius:10px; background:var(--gmw-panel); border:1px solid var(--gmw-line); display:flex; align-items:center; justify-content:center; }
.gmw-rollbox { position:relative; display:flex; flex-direction:column; height:100%; }
.gmw-roll-only { display:none; }
.gmw.roll .gmw-roll-only { display:block; }
.gmw-transport select { max-width:104px; }
.gmw-rollcanvas { flex:1; min-height:0; position:relative; }
.gmw-rollcanvas canvas { position:absolute; inset:0; }
.gmw-vel { flex:none; height:64px; border-top:1px solid var(--gmw-line); }

.gmw-transport { position:relative; display:flex; align-items:center; gap:8px; padding:6px 8px 4px; border-top:1px solid var(--gmw-line); background:var(--gmw-panel); flex:none; touch-action:none; }
.gmw-transport::before { content:''; position:absolute; top:2px; left:50%; width:46px; height:3px; margin-left:-23px; border-radius:2px; background:var(--gmw-line); }
.gmw-transport-side { display:flex; align-items:center; gap:6px; flex:0 0 auto; }
.gmw-transport-side.right { margin-left:auto; }
.gmw-transport-center { position:absolute; left:50%; top:50%; transform:translate(-50%,-50%); display:flex; align-items:center; gap:10px; justify-content:center; min-width:0; pointer-events:auto; }
.gmw.compact .gmw-transport-center { position:static; transform:none; flex:1 1 auto; margin:0 4px; }
.gmw-round { width:34px; height:34px; border-radius:50%!important; padding:0!important; display:flex; align-items:center; justify-content:center; flex:none; }
.gmw-round.on { background:var(--gmw-accent); color:#08121f; border-color:transparent; }
.gmw-round svg { width:16px; height:16px; }
.gmw.narrow .gmw-transport-center { gap:6px; }
.gmw.narrow .gmw-transport-label { display:none; }
.gmw.narrow .gmw-perf-bar { width:28px; }
.gmw.narrow .gmw-round { width:30px; height:30px; }
.gmw.narrow .gmw-bpm input { width:38px; }
.gmw-undo { width:32px!important; height:32px!important; padding:0!important; border-radius:9px!important; justify-content:center; }
.gmw-undo .gmw-transport-label { display:none; }
.gmw-undo:disabled { opacity:.32; }
.gmw-perf { display:flex; flex-direction:column; align-items:flex-start; gap:2px; font-size:9px; color:var(--gmw-dim); }
.gmw-perf-bar { width:46px; height:5px; border-radius:3px; background:var(--gmw-line); overflow:hidden; }
.gmw-perf-bar i { display:block; height:100%; width:0%; background:var(--gmw-accent); }
.gmw-perf-val { font-size:10px; color:var(--gmw-text); font-weight:600; }
.gmw-close { border-color:var(--gmw-line); }
.gmw-send-row { display:flex; align-items:center; gap:6px; padding:6px; border:1px solid var(--gmw-line); border-radius:8px; }
.gmw-send-name { flex:1; min-width:0; font-size:11px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.gmw-add-module { display:flex; align-items:center; justify-content:center; gap:8px; width:100%; padding:10px 6px; background:transparent; border:none; color:var(--gmw-text); font-size:12px; }
.gmw-add-module.small { padding:6px; font-size:11px; color:var(--gmw-dim); }
.gmw-plus-circle { position:relative; display:inline-block; width:22px; height:22px; border:2px solid currentColor; border-radius:50%; flex:none; }
.gmw-plus-circle::before { content:''; position:absolute; left:50%; top:4px; bottom:4px; width:2px; margin-left:-1px; background:currentColor; border-radius:1px; }
.gmw-plus-circle::after { content:''; position:absolute; top:50%; left:4px; right:4px; height:2px; margin-top:-1px; background:currentColor; border-radius:1px; }
.gmw-edge-fx { position:absolute; right:0; top:50%; transform:translateY(-50%); width:26px; height:64px; z-index:18; border-radius:10px 0 0 10px!important; background:var(--gmw-panel); border:1px solid var(--gmw-line); display:flex; align-items:center; justify-content:center; padding:0!important; opacity:.85; }
.gmw-edge-fx:hover { opacity:1; border-color:var(--gmw-accent); }
.gmw-project-tabs { display:flex; gap:2px; border-bottom:1px solid var(--gmw-line); padding-bottom:4px; margin-bottom:4px; }
.gmw-project-tabs button { flex:1; padding:7px 2px; font-size:11px; background:transparent; border:none; border-radius:0; color:var(--gmw-dim); }
.gmw-project-tabs button.on { color:var(--gmw-text); font-weight:600; box-shadow:inset 0 -2px 0 var(--gmw-accent); }
.gmw-about-title { font-size:15px; font-weight:700; letter-spacing:.02em; }
.gmw-about-links { display:flex; flex-direction:column; gap:6px; margin-top:12px; }
.gmw-about-link { justify-content:space-between; text-align:left; padding:9px 10px; }
.gmw-add-clip { position:absolute; z-index:60; min-width:52px; height:34px; padding:0 12px; border-radius:17px; border:1px solid rgba(255,255,255,.25); background:rgba(20,24,30,.92); color:#fff; font-size:12px; box-shadow:0 6px 18px rgba(0,0,0,.35); }
.gmw-clip-menu { position:absolute; z-index:38; display:flex; flex-direction:column; gap:2px; padding:5px; min-width:120px; background:var(--gmw-panel); border:1px solid var(--gmw-line); border-radius:10px; box-shadow:0 10px 30px rgba(0,0,0,.45); }
.gmw-clip-item { text-align:left; padding:6px 10px; background:transparent; border:none; border-radius:6px; font-size:12px; }
.gmw-clip-item:hover { background:var(--gmw-input); }
.gmw-clip-item.disabled { opacity:.32; }
.gmw-menu-title { font-size:10px; color:var(--gmw-dim); padding:4px 8px; }
.gmw-dock-open { position:absolute; right:14px; bottom:14px; z-index:30; width:26px; height:26px; padding:0!important; border-radius:100% 0 0 0!important; background:var(--gmw-btn); border:1px solid var(--gmw-line); flex:none; }
.gmw-dock-open::before { content:''; position:absolute; left:7px; top:13px; width:12px; height:2px; background:currentColor; border-radius:1px; transform-origin:left center; transform:rotate(-45deg); }
.gmw-dock-open::after { content:''; position:absolute; left:6px; top:6px; width:7px; height:7px; border-left:2px solid currentColor; border-top:2px solid currentColor; border-radius:1px 0 0 0; }
.gmw-bpm { display:flex; flex-direction:column; align-items:center; justify-content:center; width:46px; height:46px; border-radius:8px; cursor:ns-resize; touch-action:none; }
.gmw-bpm-value { font-size:16px; font-weight:700; line-height:1; }
.gmw-bpm-label { font-size:9px; color:var(--gmw-dim); margin-top:2px; }
.gmw-bpm-overlay { position:fixed; inset:0; background:rgba(0,0,0,.5); z-index:60; display:flex; align-items:center; justify-content:center; }
.gmw-bpm-dial { position:relative; width:min(300px, 76vw); height:min(300px, 76vw); border-radius:50%; background:var(--gmw-panel); border:2px solid var(--gmw-line); display:flex; flex-direction:column; align-items:center; justify-content:center; touch-action:none; box-shadow:0 12px 40px rgba(0,0,0,.4); }
.gmw-bpm-ring { position:absolute; inset:13%; border:2px solid var(--gmw-line); border-radius:50%; opacity:.8; }
.gmw-bpm-big { font-size:30px; font-weight:600; line-height:1; z-index:1; }
.gmw-bpm-time { font-size:10px; color:var(--gmw-dim); z-index:1; }
.gmw-bpm-hint { font-size:9px; color:var(--gmw-accent); z-index:1; min-height:10px; }
.gmw-bpm-step { position:absolute; width:38px; height:38px; border-radius:50%!important; background:var(--gmw-btn); border:1px solid var(--gmw-line); font-size:12px; }
.gmw-bpm-step.s-m10 { left:6%; top:42%; }
.gmw-bpm-step.s-m1 { left:15%; top:17%; }
.gmw-bpm-step.s-p1 { right:15%; top:17%; }
.gmw-bpm-step.s-p10 { right:6%; top:42%; }
.gmw-bpm-round { position:absolute; width:46px; height:46px; border-radius:50%!important; background:var(--gmw-btn); border:1px solid var(--gmw-line); display:flex; align-items:center; justify-content:center; font-size:10px; }
.gmw-bpm-round.s-metro { left:16%; bottom:10%; }
.gmw-bpm-round.s-tap { right:16%; bottom:10%; }
.gmw-bpm-close { position:absolute; top:10px; right:10px; }
.gmw-ico.metronome::before { left:2px; top:3px; width:0; height:0; border-left:5px solid transparent; border-right:5px solid transparent; border-bottom:9px solid currentColor; }
.gmw-ico.metronome::after { left:6.4px; top:1px; width:1.6px; height:10px; background:currentColor; transform:rotate(14deg); transform-origin:bottom center; }
.gmw-menu { position:absolute; left:50%; bottom:66px; max-height:60%; overflow:auto; transform:translateX(-50%); background:var(--gmw-panel); border:1px solid var(--gmw-line); border-radius:10px; padding:5px; display:flex; flex-direction:column; gap:2px; min-width:210px; z-index:34; box-shadow:0 10px 30px rgba(0,0,0,.4); }
.gmw-menu button { text-align:left; justify-content:flex-start; background:transparent; border:none; border-radius:7px; padding:8px 10px; font-size:12px; }
.gmw-menu button:hover:not(:disabled) { background:var(--gmw-input); }
.gmw-menu button:disabled { opacity:.35; }
.gmw-menu-sep { height:1px; background:var(--gmw-line); margin:4px 2px; }
.gmw-play { width:52px; height:52px; border-radius:50%!important; display:flex; align-items:center; justify-content:center; padding:0!important; border:2px solid var(--gmw-line); }
.gmw-play.on { background:var(--gmw-accent); color:#08121f; }
.gmw-rec span:first-child { color:#ff4d5e; }
.gmw-rec.on { background:#ff4d5e; color:#fff; border-radius:8px; }
.gmw-rec.on span { color:#fff; }
.gmw-bpm { display:flex; flex-direction:column; align-items:center; line-height:1; }
.gmw-bpm input { width:46px; text-align:center; padding:2px; font-weight:600; }
.gmw-bpm span { font-size:9px; color:var(--gmw-dim); margin-top:2px; }
.gmw-transport-label { font-size:9px; color:var(--gmw-dim); text-align:center; }
.gmw-tbtn { display:flex; flex-direction:column; align-items:center; justify-content:center; gap:2px; width:46px; height:46px; padding:0; background:transparent; border:none; border-radius:50%; }
.gmw-tbtn:hover { background:var(--gmw-input); }
.gmw-tbtn:hover { background:var(--gmw-input); border-radius:8px; }
.gmw-tbtn.on { color:var(--gmw-accent); }

.gmw-keys { position:relative; flex:none; width:100%; height:140px; background:var(--gmw-keyboard); }
.gmw-keys[hidden] { display:none; }
.gmw-keys canvas { position:absolute; inset:0; touch-action:none; }

.gmw-drawer { position:absolute; top:0; right:0; bottom:0; width:min(340px, 88%); background:var(--gmw-panel);
  border-left:1px solid var(--gmw-line); box-shadow:-10px 0 24px rgba(0,0,0,.35); display:flex; flex-direction:column; z-index:20;
  transform:translateX(104%); opacity:0; visibility:hidden; pointer-events:none;
  transition:transform .22s cubic-bezier(.2,.7,.3,1), opacity .18s ease, visibility .22s; }
.gmw .gmw-drawer.gmw-project-drawer { width:min(380px, 94%); }
.gmw.gmw-part .gmw-project-drawer { position:relative; inset:auto; flex:1; width:100%; min-height:0; border:0; box-shadow:none; transition:none; }
.gmw.gmw-part .gmw-project-drawer > .gmw-drawer-head-bar { display:none; }
.gmw-drawer.open { transform:none; opacity:1; visibility:visible; pointer-events:auto; }
.gmw-drawer[hidden] { display:none; }
.gmw-drawer-head-bar { display:flex; align-items:center; gap:8px; padding:8px 10px; border-bottom:1px solid var(--gmw-line); flex:none; }
.gmw-drawer-title { flex:1; font-weight:600; }
.gmw-drawer-body { flex:1; overflow:auto; padding:8px 10px 20px; display:flex; flex-direction:column; gap:8px; }
.gmw-drawer-sub { font-size:11px; color:var(--gmw-dim); margin-top:4px; }
.gmw-drawer-head { display:flex; align-items:center; gap:8px; padding:2px 0 6px; }
.gmw-tabs { display:flex; gap:6px; border-bottom:1px solid var(--gmw-line); padding-bottom:6px; }
.gmw-tabs button { flex:1; }
.gmw-song-list { display:flex; flex-direction:column; gap:4px; }
.gmw-song { display:flex; align-items:center; gap:8px; padding:7px 8px; border:1px solid var(--gmw-line); border-radius:8px; }
.gmw-song .gmw-grow { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.gmw-section { border:1px solid var(--gmw-line); border-radius:9px; overflow:hidden; }
.gmw-section > summary { list-style:none; cursor:pointer; padding:7px 9px; font-weight:600; background:var(--gmw-input); }
.gmw-section > summary::-webkit-details-marker { display:none; }
.gmw-section > summary::before { content:'▸ '; color:var(--gmw-dim); }
.gmw-section[open] > summary::before { content:'▾ '; }
.gmw-sec-body { padding:8px; display:flex; flex-direction:column; gap:7px; }

.gmw-row { display:flex; align-items:center; gap:6px; }
.gmw-row > label { color:var(--gmw-dim); min-width:38px; font-size:11px; }
.gmw-grid2 { display:grid; grid-template-columns:1fr 1fr; gap:6px; }
.gmw-grid3 { display:grid; grid-template-columns:repeat(3,1fr); gap:6px; }
.gmw-chords { display:grid; grid-template-columns:repeat(4,1fr); gap:5px; }
.gmw-chords button { padding:6px 2px; font-size:11px; }
.gmw-val { width:42px; text-align:right; color:var(--gmw-dim); font-variant-numeric:tabular-nums; }
.gmw-text { width:100%; }
.gmw-field { display:flex; flex-direction:column; gap:3px; }
.gmw-field label { font-size:11px; color:var(--gmw-dim); }

.gmw-knob-row { display:flex; gap:10px; justify-content:space-around; flex-wrap:wrap; }
.gmw-knob { display:flex; flex-direction:column; align-items:center; gap:1px; touch-action:none; cursor:ns-resize; }
.gmw-knob svg path { fill:none; stroke-width:3.5; stroke-linecap:round; }
.gmw-knob-track { stroke:var(--gmw-line); }
.gmw-knob-fill { stroke:var(--gmw-accent); }
.gmw-knob-ptr { stroke:var(--gmw-text); stroke-width:2.4; stroke-linecap:round; }
.gmw-knob-val { font-size:10px; font-variant-numeric:tabular-nums; }
.gmw-knob-lbl { font-size:9px; color:var(--gmw-dim); }
.gmw-fx-chain { display:flex; flex-direction:column; gap:6px; }
.gmw-fx { border:1px solid var(--gmw-line); border-radius:9px; overflow:hidden; }
.gmw-fx.bypassed { opacity:.5; }
.gmw-fx-head { display:flex; align-items:center; gap:6px; padding:5px 7px; background:var(--gmw-input); }
.gmw-fx-body { padding:8px; display:flex; flex-direction:column; gap:7px; }

.gmw-info { display:flex; flex-direction:column; gap:4px; }
.gmw-info-row { display:flex; justify-content:space-between; gap:8px; font-size:11px; color:var(--gmw-dim); }
.gmw-info-row b { color:var(--gmw-text); font-weight:600; }
.gmw-tempo { display:flex; align-items:center; gap:8px; }
.gmw-tempo button { width:36px; }
.gmw-tempo-val { flex:1; display:flex; align-items:baseline; justify-content:center; gap:4px; }
.gmw-tempo-val b { font-size:22px; }
.gmw-tempo-val span { font-size:10px; color:var(--gmw-dim); }
.gmw-hint { font-size:11px; color:var(--gmw-dim); line-height:1.5; }
.gmw-error-toast { position:absolute; z-index:80; top:8px; right:8px; max-width:min(420px,70%); padding:10px 14px; border-radius:10px; border:1px solid #7a3a3a; background:#2a1a1a; color:#ffd7d7; box-shadow:0 10px 30px rgba(0,0,0,.4); font-size:12px; line-height:1.45; white-space:pre-line; }
.gmw-toast { position:absolute; left:50%; bottom:16px; transform:translateX(-50%); background:rgba(0,0,0,.82); color:#fff;
  padding:7px 12px; border-radius:16px; font-size:11px; z-index:40; max-width:86%; text-align:center; pointer-events:none; }
`;
        }

        applyThemeVars() {
            const colors = this.state.colors;
            this.root.style.setProperty('--gmw-panel', colors.panel);
            this.root.style.setProperty('--gmw-text', colors.text);
            this.root.style.setProperty('--gmw-dim', colors.dim);
            this.root.style.setProperty('--gmw-line', colors.line);
            this.root.style.setProperty('--gmw-accent', colors.accent || '#4ea1ff');
            if (colors.bg) {
                this.root.style.setProperty('--gmw-bg', colors.bg);
                this.root.style.background = colors.bg;
            }
            this.root.style.setProperty('--gmw-input', colors.row);
            this.root.style.setProperty('--gmw-btn', colors.blackRow);
            this.root.style.setProperty('--gmw-keyboard', colors.keyboard || '#0d0d12');
            this.windowParts.forEach(part => { part.root.style.cssText = this.root.style.cssText; });
        }


        build() {
            const el = Widgets.el;
            this.host.replaceChildren();
            this.state.colors = Widgets.readTheme(this.host);
            this.root = el('div', {class: 'gmw', tabindex: '0'});
            this.applyThemeVars();

            this.projectBtn = el('button', {class: 'gmw-project-btn', title: '项目菜单', onclick: () => this.toggleDrawer('project')}, [
                el('span', {class: 'gmw-ico menu'})
            ]);
            this.titleEl = el('div', {class: 'gmw-title'});
            this.titleEl.addEventListener('click', () => { if (this.playing) this.togglePlay(); });
            this.counterEl = el('span', {class: 'gmw-counter'});
            this.segMix = el('button', {
                class: 'gmw-round', html: '<span class="gmw-ico faders"></span>', title: '推子 / 乐曲栏',
                onclick: () => this.setView(this.state.view === 'mix' ? 'arrange' : 'mix')
            });
            this.fullBtn = el('button', {
                class: 'gmw-mini', html: '<span class="gmw-ico full"></span>', title: '全屏',
                onclick: () => this.toggleFullscreen()
            });

            const top = el('div', {class: 'gmw-top'}, [
                this.titleEl,
                this.counterEl,
                this.projectBtn,
                this.fullBtn
            ]);

            this.strips = el('div', {class: 'gmw-strips'});

            this.arrangeCanvas = el('canvas');
            this.arrangeView = el('div', {class: 'gmw-view'}, [this.arrangeCanvas]);

            this.rollCanvas = el('canvas');
            this.rollCanvasWrap = el('div', {class: 'gmw-rollcanvas'}, [this.rollCanvas]);
            this.velCanvas = el('canvas');
            this.rollCloseBtn = el('button', {
                class: 'gmw-roll-close', html: '<span class="gmw-ico close"></span>', title: '退出乐段编辑',
                onclick: () => {
                    this.state.clipEdit = null;
                    this.setView('arrange');
                    this.arrange.render();
                }
            });
            this.rollBox = el('div', {class: 'gmw-view gmw-rollbox', hidden: 'hidden'}, [
                this.rollCanvasWrap,
                el('div', {class: 'gmw-vel'}, [this.velCanvas])
            ]);

            this.mixerEl = el('div', {class: 'gmw-mixer', hidden: 'hidden'});
            this.audioEditCanvas = el('canvas', {class: 'gmw-audio-edit-canvas'});
            this.audioMenuEl = el('div', {class: 'gmw-audio-menu'});
            this.audioEditView = el('div', {class: 'gmw-view gmw-audio-edit', hidden: 'hidden'}, [this.audioEditCanvas, this.audioMenuEl]);
            this.volumeEditCanvas = el('canvas', {class: 'gmw-audio-edit-canvas'});
            this.volumeCloseBtn = el('button', {class: 'gmw-mini gmw-volume-close', html: '<span class="gmw-ico close"></span>', title: '返回编曲', onclick: () => this.closeVolumeEditor()});
            this.volumeEditView = el('div', {class: 'gmw-view gmw-volume-edit', hidden: 'hidden'}, [this.volumeEditCanvas, this.volumeCloseBtn]);
            this.rollBox.append(this.rollCloseBtn);
            this.surface = el('div', {class: 'gmw-surface'}, [this.arrangeView, this.rollBox, this.mixerEl, this.audioEditView, this.volumeEditView]);

            this.playBtn = el('button', {class: 'gmw-play', html: '<span class="gmw-ico play"></span>', title: '播放 / 暂停（空格）', onclick: () => this.togglePlay()});
            this.recBtn = el('button', {class: 'gmw-tbtn gmw-rec', title: '录音：边放边把弹的音录进当前轨道', onclick: () => this.toggleRecord()}, [
                el('span', {class: 'gmw-ico rec'}), el('span', {class: 'gmw-transport-label', text: 'REC'})
            ]);
            this.rewindBtn = el('button', {class: 'gmw-tbtn', title: '回到开头', html: '<span class="gmw-ico rewind"></span>', onclick: () => this.rewind()});
            this.bpmValue = el('b', {class: 'gmw-bpm-value', text: String(this.state.project.bpm)});
            this.bpmControl = el('div', {class: 'gmw-bpm', title: '拖动改 BPM；点按打开速度面板'}, [
                this.bpmValue,
                el('span', {class: 'gmw-bpm-label', text: 'BPM'})
            ]);
            this.snapSelect = el('select', {onchange: event => {
                this.state.snap = Number(event.target.value);
                this.state.snapOn = true;
                this.roll.render();
            }});
            GRID_OPTIONS.forEach(item => this.snapSelect.append(Widgets.option(item.value, item.label, Math.abs(item.value - this.state.snap) < 1e-6)));

            this.toolsBtn = el('button', {class: 'gmw-tbtn', title: 'CTRL 菜单', html: '<span class="gmw-ico dots"></span>', onclick: () => this.openCtrlMenu()});
            this.keysBtn = el('button', {class: 'gmw-tbtn', title: '显示 / 隐藏底部钢琴', onclick: () => this.toggleKeyboard()}, [
                el('span', {text: '⌨'}), el('span', {class: 'gmw-transport-label', text: '键盘'})
            ]);
            this.undoBtn = el('button', {class: 'gmw-tbtn gmw-undo', title: '撤销（Ctrl+Z）', onclick: () => this.undo()}, [
                el('span', {text: '↶'}), el('span', {class: 'gmw-transport-label', text: '撤销'})
            ]);
            this.redoBtn = el('button', {class: 'gmw-tbtn gmw-undo', title: '重做（Ctrl+Shift+Z）', onclick: () => this.redo()}, [
                el('span', {text: '↷'}), el('span', {class: 'gmw-transport-label', text: '重做'})
            ]);
            this.trackSelect = el('select', {class: 'gmw-roll-only', title: '正在编辑的轨道', onchange: event => {
                this.selectTrack(event.target.value, null);
            }});

            this.cpuBar = el('i');
            this.vizBtn = el('button', {
                class: 'gmw-tbtn gmw-viz-btn', title: '可视化',
                text: '可视化',
                onclick: () => this.toggleViz()
            });
            this.closeKeysBtn = el('button', {
                class: 'gmw-round gmw-close', html: '<span class="gmw-ico close"></span>', title: '关闭底部面板',
                onclick: () => this.setDockOpen(false)
            });
            this.edgeFxBtn = el('button', {
                class: 'gmw-edge-fx', title: 'FX / 乐器',
                html: '<span class="gmw-ico chev-l"></span>',
                onclick: () => this.toggleDrawer('fx')
            });
            this.dockOpenBtn = el('button', {
                class: 'gmw-dock-open', title: '打开底部面板',
                onclick: () => this.setDockOpen(true)
            });

            this.transport = el('div', {class: 'gmw-transport'}, [
                el('div', {class: 'gmw-transport-side'}, [this.segMix]),
                el('div', {class: 'gmw-transport-center'}, [
                    this.recBtn,
                    this.rewindBtn,
                    this.playBtn,
                    this.bpmControl,
                    this.toolsBtn
                ]),
                el('div', {class: 'gmw-transport-side right'}, [
                    this.undoBtn, this.redoBtn, this.vizBtn, this.closeKeysBtn
                ])
            ]);

            this.keysCanvas = el('canvas');
            this.keysBox = el('div', {class: 'gmw-keys'}, [this.keysCanvas]);
            this.padsBox = el('div', {class: 'gmw-pads', hidden: 'hidden'});
            this.audioBox = el('div', {class: 'gmw-audio-dock', hidden: 'hidden'});
            this.keysBox.hidden = true;
            this.padsBox.hidden = true;
            this.audioBox.hidden = true;
            this.syncDockButtons();

            const stage = el('div', {class: 'gmw-stage'}, [this.surface]);
            const body = el('div', {class: 'gmw-body'}, [this.strips, stage]);
            this.dockEl = el('div', {class: 'gmw-dock'}, [this.transport, this.keysBox, this.padsBox, this.audioBox]);

            this.fxDrawer = el('div', {class: 'gmw-drawer'});
            this.projectDrawer = el('div', {class: 'gmw-drawer gmw-project-drawer'});
            this.toolsDrawer = el('div', {class: 'gmw-drawer'});
            this.toast = el('div', {class: 'gmw-toast', hidden: 'hidden'});
            this.errorToast = el('div', {class: 'gmw-error-toast', hidden: 'hidden'});

            this.root.append(top, body, this.dockEl, this.edgeFxBtn, this.dockOpenBtn, this.fxDrawer, this.projectDrawer, this.toolsDrawer, this.toast, this.errorToast);
            this.host.append(this.root);

            this.arrange = new Arrange.View({
                canvas: this.arrangeCanvas,
                state: this.state,
                onSelectTrack: (id, clip) => this.selectTrack(id, clip),
                onSelectMaster: () => this.selectMaster(),
                onOpenTrack: (id, clip, kind) => this.openClip(id, clip, kind),
                onClipMenu: (track, clip, kind, x, y) => this.openClipMenu(track, clip, kind, x, y),
                onEmptyTap: (trackId, beat, x, y) => this.showAddClip(trackId, beat, x, y),
                onTimeSelect: (start, end) => this.selectTimeRange(start, end),
                onTimeClear: () => this.clearTimeSelection(),
                onTimeMenu: (x, y) => this.openTimeMenu(x, y),
                onTimePaste: (beat, x, y) => this.openTimePasteMenu(beat, x, y),
                onTimeLongPress: (beat, had, x, y) => this.openTimeLongPress(beat, had, x, y),
                onMultiMenu: (entries, x, y) => this.openMultiMenu(entries, x, y),
                onEmptyLongPress: (trackId, beat, x, y) => this.openEmptyLongPress(trackId, beat, x, y),
                onAutomationAddPoint: (track, auto, beat, value) => {
                    Model.addAutomationPoint(auto, beat, value);
                    this.commit();
                    this.arrange.render();
                },
                onAutomationAddClip: (track, auto, beat, x, y) => this.showAddAutomationClip(track, auto, beat, x, y),
                onAutomationPointMenu: (track, auto, point, x, y) => this.openAutomationPointMenu(track, auto, point, x, y),
                onVolumeClipMenu: (track, auto, clip, x, y) => this.openVolumeClipMenu(track, auto, clip, x, y),
                onClipShift: message => this.flash(message),
                onSeek: beat => this.seek(beat),
                onRuler: beat => this.rulerTap(beat),
                onEdit: () => { this.adoptEditedNotes(); this.commit(); },
                onChange: () => { this.updateMetersSoon(); this.updateCounter(); },
                onLoop: (start, end) => this.setLoopPoint(start, end),
                onScroll: () => { if (this.stripList) this.stripList.scrollTop = this.state.aScrollY || 0; },
                onRowZoom: () => this.applyRowHeight(),
                isPlaying: () => this.playing,
                onPause: () => { if (this.playing) this.togglePlay(); }
            });

            this.roll = new PianoRoll.Roll({
                onNoteMenu: (notes, x, y) => this.openNoteMenu(notes, x, y),
                onSelectionMenu: (notes, x, y) => this.openNoteMenu(notes, x, y),
                canvas: this.rollCanvas,
                velCanvas: this.velCanvas,
                state: this.state,
                onChange: () => { this.updateCounter(); if (this.engine.ac) this.engine.sync(this.state.project); },
                onEdit: () => { this.adoptEditedNotes(); this.commit(); },
                onNoteAdded: note => this.adoptNewNote(note),
                onAudition: (track, pitch) => this.audition(track, pitch),
                onSeek: beat => this.seek(beat),
                onLoop: (start, end) => this.setLoopPoint(start, end)
            });

            this.piano = new Keyboard.Piano({
                canvas: this.keysCanvas,
                state: this.state,
                onPress: pitch => this.notePressed(pitch),
                onRelease: pitch => this.noteReleased(pitch)
            });

            this.updateTitle();
            this.updateCounter();
        }


        bindAudioEditor() {
            const canvas = this.audioEditCanvas;
            if (!canvas) return;
            const pointers = new Map();
            let pinch = null;
            let pan = null;
            const clipNow = () => {
                if (!this.state.audioEdit) return null;
                const track = this.state.project.tracks.filter(item => item.id === this.state.audioEdit.trackId)[0];
                return track && (track.audio || []).filter(item => item.id === this.state.audioEdit.clipId)[0];
            };
            const zoomAt = (clientX, factor) => {
                const clip = clipNow();
                if (!clip) return;
                const rect = canvas.getBoundingClientRect();
                const width = Math.max(1, rect.width);
                const x = Core.clamp(clientX - rect.left, 0, width);
                const oldVisible = Math.max(0.05, (clip.dur || 1) / (this.state.audioZoom || 1));
                const anchorBeat = (this.state.audioScroll || clip.start) + (x / width) * oldVisible;
                const nextZoom = Core.clamp((this.state.audioZoom || 1) * factor, 1, 64);
                const nextVisible = Math.max(0.05, (clip.dur || 1) / nextZoom);
                this.state.audioZoom = nextZoom;
                this.state.audioScroll = Core.clamp(anchorBeat - (x / width) * nextVisible, clip.start, Math.max(clip.start, clip.start + (clip.dur || 1) - nextVisible));
                this.renderAudioClipEditor();
            };
            canvas.addEventListener('wheel', event => {
                if (!this.state.audioEdit) return;
                event.preventDefault();
                if (event.ctrlKey || event.metaKey) {
                    zoomAt(event.clientX, event.deltaY > 0 ? 1 / 1.12 : 1.12);
                } else {
                    const clip = clipNow();
                    if (!clip) return;
                    const visible = Math.max(0.05, (clip.dur || 1) / (this.state.audioZoom || 1));
                    const step = event.deltaX || event.deltaY;
                    this.state.audioScroll = Core.clamp((this.state.audioScroll || clip.start) + Math.sign(step) * visible * 0.12, clip.start, Math.max(clip.start, clip.start + (clip.dur || 1) - visible));
                    this.renderAudioClipEditor();
                }
            }, {passive: false});
            canvas.addEventListener('pointerdown', event => {
                const rect = canvas.getBoundingClientRect();
                pointers.set(event.pointerId, {x: event.clientX, y: event.clientY});
                if (pointers.size === 2) {
                    const list = Array.from(pointers.values());
                    pinch = {dx: Math.max(8, Math.abs(list[0].x - list[1].x)), dy: Math.max(8, Math.abs(list[0].y - list[1].y)), zoom: this.state.audioZoom || 1, focal: (this.state.audioScroll || 0)};
                    pan = null;
                } else if (pointers.size === 1) {
                    pan = {x: event.clientX, scroll: this.state.audioScroll || 0};
                }
                try { canvas.setPointerCapture(event.pointerId); } catch (error) { }
            });
            canvas.addEventListener('pointermove', event => {
                if (!pointers.has(event.pointerId)) return;
                pointers.set(event.pointerId, {x: event.clientX, y: event.clientY});
                const clip = clipNow();
                if (!clip) return;
                if (pinch && pointers.size >= 2) {
                    const list = Array.from(pointers.values());
                    const dx = Math.max(8, Math.abs(list[0].x - list[1].x));
                    if (Math.abs(dx / pinch.dx - 1) > 0.02) {
                        const rect = canvas.getBoundingClientRect();
                        const width = Math.max(1, rect.width);
                        const centerX = (list[0].x + list[1].x) / 2;
                        const oldVisible = Math.max(0.05, (clip.dur || 1) / pinch.zoom);
                        const anchorBeat = pinch.focal + Core.clamp((centerX - rect.left) / width, 0, 1) * oldVisible;
                        const nextZoom = Core.clamp(pinch.zoom * dx / pinch.dx, 1, 64);
                        const nextVisible = Math.max(0.05, (clip.dur || 1) / nextZoom);
                        this.state.audioZoom = nextZoom;
                        this.state.audioScroll = Core.clamp(anchorBeat - Core.clamp((centerX - rect.left) / width, 0, 1) * nextVisible, clip.start, Math.max(clip.start, clip.start + (clip.dur || 1) - nextVisible));
                        this.renderAudioClipEditor();
                    }
                    return;
                }
                if (pan && pointers.size === 1) {
                    const rect = canvas.getBoundingClientRect();
                    const visible = Math.max(0.05, (clip.dur || 1) / (this.state.audioZoom || 1));
                    const delta = (event.clientX - pan.x) / Math.max(1, rect.width) * visible;
                    this.state.audioScroll = Core.clamp(pan.scroll - delta, clip.start, Math.max(clip.start, clip.start + (clip.dur || 1) - visible));
                    this.renderAudioClipEditor();
                }
            });
            const end = event => {
                pointers.delete(event.pointerId);
                if (pointers.size < 2) pinch = null;
                if (!pointers.size) pan = null;
            };
            canvas.addEventListener('pointerup', end);
            canvas.addEventListener('pointercancel', end);
        }

        volumeRange(auto, clip) {
            const duration = Math.max(0.25, clip.end - clip.start);
            const zoom = Core.clamp(this.state.volumeZoom || 1, 1, 8);
            const span = duration / zoom;
            let start = (this.state.volumeCenter || (clip.start + duration / 2)) - span / 2;
            start = Core.clamp(start, clip.start, Math.max(clip.start, clip.end - span));
            if (clip.end - clip.start <= span + 1e-6) start = clip.start;
            return {start, end: start + span, span, zoom};
        }

        volumeEditorHit(event) {
            const editor = this.state.volumeEdit;
            if (!editor) return null;
            const track = this.state.project.tracks.filter(item => item.id === editor.trackId)[0];
            const auto = track && (track.automation || []).filter(item => item.id === editor.autoId)[0];
            const clip = auto && (auto.clips || []).filter(item => item.id === editor.clipId)[0];
            if (!track || !auto || !clip) return null;
            const canvas = this.volumeEditCanvas;
            const rect = canvas.getBoundingClientRect();
            const width = Math.max(1, rect.width || 1);
            const height = Math.max(1, rect.height || 1);
            const range = this.volumeRange(auto, clip);
            const spec = Model.automationSpec(auto);
            const x = (event ? event.clientX : 0) - rect.left;
            const y = (event ? event.clientY : 0) - rect.top;
            const beat = range.start + Core.clamp(x / width, 0, 1) * (range.end - range.start);
            const value = spec.max - Core.clamp((y - 24) / Math.max(1, height - 48), 0, 1) * (spec.max - spec.min);
            return {track, auto, clip, range, spec, beat, value, x, y, width, height};
        }

        volumeEditorPointAt(event) {
            const hit = this.volumeEditorHit(event);
            if (!hit) return null;
            const top = 24;
            const bottom = hit.height - 24;
            const xOf = beat => (beat - hit.range.start) / Math.max(1e-6, hit.range.end - hit.range.start) * (hit.width - 20) + 10;
            const yOf = value => bottom - Core.clamp((value - hit.spec.min) / Math.max(1e-6, hit.spec.max - hit.spec.min), 0, 1) * (bottom - top);
            let best = null;
            let bestDist = 14;
            (hit.auto.points || []).forEach(point => {
                const dist = Math.hypot(xOf(point.beat) - hit.x, yOf(point.value) - hit.y);
                if (dist < bestDist) { bestDist = dist; best = point; }
            });
            return best ? {point: best, hit} : null;
        }

        openVolumePointsMenu(auto, points, clientX, clientY) {
            const selected = Array.from(new Set(points || []));
            if (!auto || !selected.length) return;
            const anchor = Widgets.el('span');
            anchor.style.cssText = 'position:absolute;width:1px;height:1px;';
            const rootRect = this.root.getBoundingClientRect();
            anchor.style.left = (clientX - rootRect.left) + 'px';
            anchor.style.top = (clientY - rootRect.top) + 'px';
            this.root.append(anchor);
            const single = selected.length === 1;
            this.showMenu(anchor, [
                {label: single ? (selected[0].curve ? '转成直线点' : '转成曲线点') : '全部转成曲线点', action: () => {
                    selected.forEach(point => { point.curve = single ? !point.curve : true; });
                    this.state.volumePoints = selected;
                    this.commit();
                    this.renderVolumeEditor();
                }},
                ...(!single ? [{label: '全部转成直线点', action: () => {
                    selected.forEach(point => { point.curve = false; });
                    this.state.volumePoints = selected;
                    this.commit();
                    this.renderVolumeEditor();
                }}] : []),
                {label: single ? '删除点' : '删除 ' + selected.length + ' 个点', action: () => {
                    auto.points = (auto.points || []).filter(point => !selected.includes(point));
                    this.state.volumePoints = [];
                    this.commit();
                    this.renderVolumeEditor();
                }}
            ]);
            setTimeout(() => anchor.remove(), 0);
        }

        openVolumePointMenu(point, clientX, clientY) {
            const editor = this.state.volumeEdit;
            const track = editor && this.state.project.tracks.filter(item => item.id === editor.trackId)[0];
            const auto = track && (track.automation || []).filter(item => item.id === editor.autoId)[0];
            if (auto) this.openVolumePointsMenu(auto, [point], clientX, clientY);
        }

        volumePointsInSelection(hit, x0, y0, x1, y1) {
            if (!hit) return [];
            const left = Math.min(x0, x1);
            const right = Math.max(x0, x1);
            const top = Math.min(y0, y1);
            const bottom = Math.max(y0, y1);
            const innerTop = 24;
            const innerBottom = hit.height - 24;
            const xOf = beat => (beat - hit.range.start) / Math.max(1e-6, hit.range.end - hit.range.start) * (hit.width - 20) + 10;
            const yOf = value => innerBottom - Core.clamp((value - hit.spec.min) / Math.max(1e-6, hit.spec.max - hit.spec.min), 0, 1) * (innerBottom - innerTop);
            return (hit.auto.points || []).filter(point => {
                if (point.beat < hit.clip.start - 1e-6 || point.beat > hit.clip.end + 1e-6) return false;
                const x = xOf(point.beat);
                const y = yOf(point.value);
                return x >= left && x <= right && y >= top && y <= bottom;
            });
        }

        splitVolumeClip(auto, clip, beat) {
            const at = Core.clamp(Number(beat) || 0, clip.start, clip.end);
            if (at <= clip.start + 0.25 || at >= clip.end - 0.25) {
                this.flash('把播放头放到音量乐段中间再分割');
                return;
            }
            auto.clips = auto.clips || [];
            auto.clips.push({id: Core.uid('aclip'), start: at, end: clip.end});
            clip.end = at;
            this.commit();
            this.buildStrips();
            this.arrange.render();
            this.flash('已分割音量乐段');
        }

        openVolumeEditor(track, auto, clip) {
            if (!track || !auto || !clip) return;
            this.closeDrawers();
            this.closeClipMenu();
            this.state.volumeEdit = {trackId: track.id, autoId: auto.id, clipId: clip.id};
            this.state.volumeZoom = 1;
            this.state.volumeCenter = clip.start + (clip.end - clip.start) / 2;
            this.state.volumePoints = [];
            this.state.clipSel = {trackId: track.id, start: clip.start, end: clip.end, kind: 'volume', clipId: clip.id, autoId: auto.id};
            this.setView('volumeEdit');
            this.renderVolumeEditor();
        }

        closeVolumeEditor() {
            this.state.volumeEdit = null;
            this.state.volumeZoom = 1;
            this.state.volumePoints = [];
            this.setView('arrange');
            if (this.arrange) this.arrange.render();
        }

        bindVolumeEditor() {
            const canvas = this.volumeEditCanvas;
            if (!canvas) return;
            const pointers = new Map();
            let drag = null;
            let pinch = null;
            const addHit = hit => {
                if (!hit || hit.beat < hit.clip.start - 1e-6 || hit.beat > hit.clip.end + 1e-6) return null;
                const point = Model.addAutomationPoint(hit.auto, hit.beat, hit.value);
                this.renderVolumeEditor();
                return point;
            };
            const addAt = event => addHit(this.volumeEditorHit(event));
            const selectBox = (hit, x0, y0, x1, y1) => {
                this.state.volumePoints = this.volumePointsInSelection(hit, x0, y0, x1, y1);
                this.renderVolumeEditor();
            };
            canvas.addEventListener('pointerdown', event => {
                if (!this.state.volumeEdit || event.button === 2) return;
                event.preventDefault();
                pointers.set(event.pointerId, {x: event.clientX, y: event.clientY});
                if (pointers.size === 2) {
                    if (drag && drag.timer) clearTimeout(drag.timer);
                    const list = Array.from(pointers.values());
                    const midX = (list[0].x + list[1].x) / 2;
                    const midY = (list[0].y + list[1].y) / 2;
                    const hit = this.volumeEditorHit({clientX: midX, clientY: midY});
                    pinch = {
                        dist: Math.max(1, Math.hypot(list[0].x - list[1].x, list[0].y - list[1].y)),
                        zoom: this.state.volumeZoom || 1,
                        focalBeat: hit ? hit.beat : null
                    };
                    drag = null;
                    return;
                }
                if (pointers.size > 2) return;
                const hit = this.volumeEditorHit(event);
                if (!hit || hit.beat < hit.clip.start - 1e-6 || hit.beat > hit.clip.end + 1e-6) return;
                const pointHit = this.volumeEditorPointAt(event);
                if (pointHit) {
                    drag = {
                        mode: 'point', pointerId: event.pointerId, auto: hit.auto, point: pointHit.point,
                        startX: hit.x, startY: hit.y, moved: false, timer: null
                    };
                    drag.timer = setTimeout(() => {
                        if (!drag || drag.mode !== 'point' || drag.moved) return;
                        drag.mode = 'select';
                        drag.boxX = drag.startX;
                        drag.boxY = drag.startY;
                        const now = this.volumeEditorHit({clientX: event.clientX, clientY: event.clientY});
                        selectBox(now || hit, drag.boxX, drag.boxY, drag.boxX, drag.boxY);
                    }, 500);
                } else {
                    drag = {
                        mode: 'pending', pointerId: event.pointerId, auto: hit.auto, clip: hit.clip,
                        startX: hit.x, startY: hit.y, startBeat: hit.beat, startValue: hit.value,
                        lastBeat: hit.beat, started: false, timer: null
                    };
                    drag.timer = setTimeout(() => {
                        if (!drag || drag.mode !== 'pending' || drag.started) return;
                        drag.mode = 'select';
                        drag.boxX = drag.startX;
                        drag.boxY = drag.startY;
                        const now = this.volumeEditorHit({clientX: event.clientX, clientY: event.clientY});
                        selectBox(now || hit, drag.boxX, drag.boxY, drag.boxX, drag.boxY);
                    }, 500);
                }
                try { canvas.setPointerCapture(event.pointerId); } catch (error) { }
            });
            canvas.addEventListener('pointermove', event => {
                if (pointers.has(event.pointerId)) pointers.set(event.pointerId, {x: event.clientX, y: event.clientY});
                if (pointers.size >= 2 && pinch) {
                    const list = Array.from(pointers.values());
                    const dist = Math.max(1, Math.hypot(list[0].x - list[1].x, list[0].y - list[1].y));
                    this.state.volumeZoom = Core.clamp(pinch.zoom * dist / pinch.dist, 1, 8);
                    if (pinch.focalBeat != null) this.state.volumeCenter = pinch.focalBeat;
                    this.renderVolumeEditor();
                    return;
                }
                if (!drag || event.pointerId !== drag.pointerId) return;
                const hit = this.volumeEditorHit(event);
                if (!hit || hit.beat < hit.clip.start - 1e-6 || hit.beat > hit.clip.end + 1e-6) return;
                if (drag.mode === 'select') {
                    selectBox(hit, drag.boxX, drag.boxY, hit.x, hit.y);
                    return;
                }
                if (drag.mode === 'point') {
                    if (Math.abs(hit.x - drag.startX) > 3 || Math.abs(hit.y - drag.startY) > 3) {
                        drag.moved = true;
                        if (drag.timer) { clearTimeout(drag.timer); drag.timer = null; }
                    }
                    if (drag.moved) {
                        drag.point.beat = Core.clamp(hit.beat, hit.clip.start, hit.clip.end);
                        drag.point.value = hit.value;
                        this.state.volumePoints = [drag.point];
                        this.renderVolumeEditor();
                    }
                    return;
                }
                const moved = Math.hypot(hit.x - drag.startX, hit.y - drag.startY) >= 8;
                if (drag.mode === 'pending' && moved) {
                    if (drag.timer) clearTimeout(drag.timer);
                    drag.mode = 'draw';
                    drag.started = true;
                    addHit({auto: drag.auto, clip: drag.clip, beat: drag.startBeat, value: drag.startValue});
                }
                if (drag.mode === 'draw' && moved && Math.abs(hit.beat - drag.lastBeat) >= 0.06) {
                    drag.lastBeat = hit.beat;
                    addAt(event);
                }
            });
            const end = event => {
                pointers.delete(event.pointerId);
                if (pointers.size < 2) pinch = null;
                if (!drag || event.pointerId !== drag.pointerId) return;
                if (drag.timer) { clearTimeout(drag.timer); drag.timer = null; }
                if (drag.mode === 'select') {
                    const hit = this.volumeEditorHit(event);
                    if (hit) selectBox(hit, drag.boxX, drag.boxY, hit.x, hit.y);
                    const auto = drag.auto;
                    const selected = (this.state.volumePoints || []).slice();
                    drag = null;
                    if (selected.length) this.openVolumePointsMenu(auto, selected, event.clientX, event.clientY);
                    this.renderVolumeEditor();
                    return;
                }
                if (drag.mode === 'point') {
                    if (drag.moved) {
                        drag = null;
                        this.commit();
                        this.renderVolumeEditor();
                        return;
                    }
                    const auto = drag.auto;
                    const point = drag.point;
                    drag = null;
                    this.openVolumePointsMenu(auto, [point], event.clientX, event.clientY);
                    this.renderVolumeEditor();
                    return;
                }
                if (drag.mode === 'pending') addHit({auto: drag.auto, clip: drag.clip, beat: drag.startBeat, value: drag.startValue});
                drag = null;
                this.commit();
                this.renderVolumeEditor();
            };
            canvas.addEventListener('pointerup', end);
            canvas.addEventListener('pointercancel', event => {
                pointers.delete(event.pointerId);
                if (drag && drag.timer) clearTimeout(drag.timer);
                drag = null;
                if (pointers.size < 2) pinch = null;
            });
            canvas.addEventListener('wheel', event => {
                if (!this.state.volumeEdit) return;
                event.preventDefault();
                const hit = this.volumeEditorHit(event);
                if (!hit) return;
                this.state.volumeCenter = hit.beat;
                this.state.volumeZoom = Core.clamp((this.state.volumeZoom || 1) * (event.deltaY < 0 ? 1.2 : 0.8), 1, 8);
                this.renderVolumeEditor();
            }, {passive: false});
        }

        renderVolumeEditor() {
            const editor = this.state.volumeEdit;
            const canvas = this.volumeEditCanvas;
            if (!editor || !canvas) return;
            const track = this.state.project.tracks.filter(item => item.id === editor.trackId)[0];
            const auto = track && (track.automation || []).filter(item => item.id === editor.autoId)[0];
            const clip = auto && (auto.clips || []).filter(item => item.id === editor.clipId)[0];
            if (!track || !auto || !clip) {
                this.closeVolumeEditor();
                return;
            }
            const rect = this.volumeEditView.getBoundingClientRect();
            const width = Math.max(180, Math.floor(rect.width || 1000));
            const height = Math.max(160, Math.floor(rect.height || 360));
            const dpr = Math.min(2, window.devicePixelRatio || 1);
            canvas.width = Math.floor(width * dpr);
            canvas.height = Math.floor(height * dpr);
            canvas.style.width = width + 'px';
            canvas.style.height = height + 'px';
            const ctx = canvas.getContext('2d');
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            ctx.clearRect(0, 0, width, height);
            const colors = this.state.colors || Widgets.DARK;
            const range = this.volumeRange(auto, clip);
            const spec = Model.automationSpec(auto);
            const top = 24;
            const bottom = height - 24;
            const xOf = beat => (beat - range.start) / Math.max(1e-6, range.end - range.start) * (width - 20) + 10;
            const yOf = value => bottom - Core.clamp((value - spec.min) / Math.max(1e-6, spec.max - spec.min), 0, 1) * (bottom - top);
            ctx.fillStyle = colors.panel || '#151515';
            ctx.fillRect(0, 0, width, height);
            ctx.strokeStyle = colors.line || 'rgba(255,255,255,.12)';
            const bpb = this.state.project.beatsPerBar || 4;
            for (let beat = Math.ceil(range.start); beat <= range.end + 1e-6; beat += 1) {
                const x = xOf(beat);
                ctx.globalAlpha = beat % bpb === 0 ? 0.6 : 0.16;
                ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x, bottom); ctx.stroke();
            }
            for (let i = 0; i <= 4; i += 1) {
                const y = top + (bottom - top) * i / 4;
                ctx.globalAlpha = 0.16;
                ctx.beginPath(); ctx.moveTo(10, y); ctx.lineTo(width - 10, y); ctx.stroke();
            }
            ctx.globalAlpha = 1;
            const points = (auto.points || []).slice().sort((a, b) => a.beat - b.beat);
            if (points.length) {
                ctx.beginPath();
                let started = false;
                const step = Math.max(0.0625, (range.end - range.start) / 500);
                for (let beat = range.start; beat <= range.end + 1e-6; beat += step) {
                    const value = Model.automationValueAt(auto, beat);
                    if (value == null) continue;
                    const x = xOf(beat);
                    const y = yOf(value);
                    if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
                }
                if (started) {
                    ctx.strokeStyle = track.color || colors.accent || '#4ea1ff';
                    ctx.lineWidth = 1.8;
                    ctx.stroke();
                }
                points.forEach(point => {
                    const x = xOf(point.beat);
                    if (x < -10 || x > width + 10) return;
                    const y = yOf(point.value);
                    const selected = (this.state.volumePoints || []).includes(point);
                    ctx.beginPath();
                    ctx.arc(x, y, selected ? 6 : (point.curve ? 4 : 4.8), 0, Math.PI * 2);
                    ctx.fillStyle = point.curve ? '#ffd166' : (track.color || colors.accent || '#4ea1ff');
                    ctx.fill();
                    ctx.strokeStyle = selected ? '#ffffff' : '#111';
                    ctx.lineWidth = selected ? 1.6 : 1;
                    ctx.stroke();
                });
            } else {
                const y = yOf(spec.def);
                ctx.beginPath();
                ctx.moveTo(10, y);
                ctx.lineTo(width - 10, y);
                ctx.strokeStyle = track.color || colors.accent || '#4ea1ff';
                ctx.lineWidth = 1.8;
                ctx.stroke();
            }
        }

        bind() {
            this.keyHandler = event => this.handleKey(event);
            this.root.addEventListener('keydown', this.keyHandler);

            this.watchTheme();
            this.bindAudioEditor();
            this.bindVolumeEditor();
            this.soloCheckTimer = setInterval(() => this.checkSoloWarnings(), 50);
            this.fullscreenHandler = () => this.syncFullscreenButton();
            document.addEventListener('fullscreenchange', this.fullscreenHandler);
            document.addEventListener('webkitfullscreenchange', this.fullscreenHandler);
            this.strips.addEventListener('scroll', () => {
                if (!this.stripList) return;
                this.state.aScrollY = this.stripList.scrollTop;
                this.arrange.render();
            }, true);
            const resetRange = input => {
                if (!input || !input._gmwDefault) return;
                input.value = input._gmwDefault;
                input.dispatchEvent(new Event('input', {bubbles: true}));
                input.dispatchEvent(new Event('change', {bubbles: true}));
            };
            this.root.addEventListener('dblclick', event => {
                const range = event.target && event.target.closest && event.target.closest('input[type=range]');
                if (range) {
                    if (range._gmwDefault == null) range._gmwDefault = range.defaultValue || range.value;
                    resetRange(range);
                }
            });
            this.root.addEventListener('pointerdown', event => {
                const range = event.target && event.target.closest && event.target.closest('input[type=range]');
                if (range) {
                    if (range._gmwDefault == null) range._gmwDefault = range.value;
                    const now = Date.now();
                    if (this.lastRange === range && now - (this.lastRangeAt || 0) < 380) {
                        resetRange(range);
                        this.lastRange = null;
                        this.lastRangeAt = 0;
                        event.preventDefault();
                        return;
                    }
                    this.lastRange = range;
                    this.lastRangeAt = now;
                }
                setTimeout(() => this.checkRouteStatus(), 0);
                if (event.target === this.root || event.target === this.surface) this.root.focus({preventScroll: true});
                const onCanvas = event.target && event.target.tagName === 'CANVAS';
                if (onCanvas && (this.drawers.fx || this.drawers.project || this.drawers.tools)) {
                    this.closeDrawers();
                }
            });

            let bpmDrag = null;
            this.bpmControl.addEventListener('pointerdown', event => {
                event.stopPropagation();
                bpmDrag = {y: event.clientY, bpm: this.state.project.bpm, moved: false};
                try { this.bpmControl.setPointerCapture(event.pointerId); } catch (error) { }
            });
            this.bpmControl.addEventListener('pointermove', event => {
                if (!bpmDrag) return;
                const dy = bpmDrag.y - event.clientY;
                if (!bpmDrag.moved && Math.abs(dy) < 6) return;
                bpmDrag.moved = true;
                this.setBpm(bpmDrag.bpm + dy / 4, false);
            });
            const endBpmDrag = () => {
                if (bpmDrag && bpmDrag.moved) {
                    if (this.playing) this.startPlayback(this.state.playhead);
                    this.commit();
                }
                bpmDrag = null;
            };
            this.bpmControl.addEventListener('pointerup', event => {
                const moved = bpmDrag && bpmDrag.moved;
                endBpmDrag();
                if (!moved) this.openBpmPanel();
                event.stopPropagation();
            });
            this.bpmControl.addEventListener('pointercancel', endBpmDrag);

            let dockDrag = null;
            let swallowClick = false;
            const transport = this.transport;
            transport.addEventListener('pointerdown', event => {
                if (this.pianoRoot || event.target.closest('input, select, button, .gmw-bpm')) return;
                dockDrag = {
                    id: event.pointerId,
                    y: event.clientY,
                    height: this.state.keysOn ? this.state.keysH : 0,
                    moved: false
                };
                try { transport.setPointerCapture(event.pointerId); } catch (error) { }
            });
            transport.addEventListener('pointermove', event => {
                if (!dockDrag || event.pointerId !== dockDrag.id) return;
                const dy = dockDrag.y - event.clientY;
                if (!dockDrag.moved && Math.abs(dy) < 8) return;
                dockDrag.moved = true;
                if (this.state.dockKind === 'none') return;
                const next = dockDrag.height + dy;
                if (next < 32) {
                    if (!this.vizOpen) this.setKeysVisible(false);
                } else {
                    this.setKeyboardHeight(next);
                    this.setKeysVisible(true);
                }
            });
            const endDockDrag = () => {
                if (dockDrag && dockDrag.moved) {
                    swallowClick = true;
                    setTimeout(() => { swallowClick = false; }, 0);
                }
                dockDrag = null;
            };
            transport.addEventListener('pointerup', endDockDrag);
            transport.addEventListener('pointercancel', endDockDrag);
            transport.addEventListener('click', event => {
                if (!swallowClick) return;
                swallowClick = false;
                event.stopPropagation();
                event.preventDefault();
            }, true);

            if (typeof ResizeObserver !== 'undefined') {
                this.resizeObserver = new ResizeObserver(() => {
                    this.root.classList.toggle('narrow', (this.surface.clientWidth || 0) < 560);
                    this.root.classList.toggle('compact', (this.root.clientWidth || 0) < 640);
                    this.resizeViews();
                    if (this.state.view === 'mix') this.sizeMixFaders();
                });
                this.resizeObserver.observe(this.surface);
                this.resizeObserver.observe(this.root);
            } else {
                this.windowResize = () => this.resizeViews();
                window.addEventListener('resize', this.windowResize);
            }
        }

        watchTheme() {
            const MO = window.MutationObserver || (typeof MutationObserver !== 'undefined' ? MutationObserver : null);
            if (!MO) return;
            const onThemeChange = () => this.refreshTheme();
            this.themeObserver = new MO(onThemeChange);
            [document.documentElement, document.body].forEach(node => {
                if (!node) return;
                this.themeObserver.observe(node, {attributes: true, attributeFilter: ['class', 'style', 'data-theme']});
            });
            if (typeof window.matchMedia === 'function') {
                this.themeMedia = window.matchMedia('(prefers-color-scheme: dark)');
                this.themeMediaHandler = () => this.refreshTheme();
                if (this.themeMedia.addEventListener) this.themeMedia.addEventListener('change', this.themeMediaHandler);
            }
        }

        refreshTheme() {
            const next = Widgets.readTheme(this.host);
            const prev = this.state.colors || {};
            if (next.accent === prev.accent && next.text === prev.text && next.panel === prev.panel && next.bg === prev.bg) {
                return;
            }
            this.state.colors = next;
            this.applyThemeVars();
            if (this.arrange) this.arrange.render();
            if (this.roll) this.roll.render();
            if (this.piano) this.piano.render();
            if (this.padsBox && this.state.dockKind === 'pads') this.buildPads();
            this.buildStrips();
            if (this.drawers.fx) this.renderFx();
        }

        resizeViews() {
            if (this.state.view === 'arrange') this.arrange.resize();
            else if (this.state.view === 'roll') this.roll.resize();
            if (this.state.view !== 'mix') this.roll.renderVelocity();
            this.piano.resize();
            if (this.state.view === 'mix' && this.player) this.renderPlayerPreview();
            if (this.state.view === 'audioEdit') this.renderAudioClipEditor();
            if (this.state.view === 'volumeEdit') this.renderVolumeEditor();
            this.syncStripPadding();
        }

        applyRowHeight() {
            const height = (this.state.rowH || Arrange.ROW_H) + 'px';
            if (!this.stripList) return;
            this.stripList.querySelectorAll('.gmw-strip').forEach(row => { row.style.height = height; });
        }

        syncStripPadding() {
            if (!this.stripList) return;
            if (this.stripList) this.stripList.style.paddingBottom = '0px';
        }

        handleKey(event) {
            const tag = (event.target && event.target.tagName) || '';
            if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') {
                if (event.key === 'Escape') event.target.blur();
                return;
            }
            if (event.code === 'Space' || event.key === ' ') {
                event.preventDefault();
                this.togglePlay();
                return;
            }
            if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
                event.preventDefault();
                if (event.shiftKey) this.redo();
                else this.undo();
                return;
            }
            if (this.state.view === 'roll' && this.roll.handleKey(event)) {
                event.preventDefault();
                return;
            }
            if (this.state.view === 'arrange' && (event.key === 'Delete' || event.key === 'Backspace') && this.state.audioSel) {
                event.preventDefault();
                this.deleteSelectedAudio();
                return;
            }
            if (event.key === 'Escape') this.closeDrawers();
        }


        setView(view, keepClipEdit) {
            this.state.view = view;
            if (view === 'roll' && !keepClipEdit) this.state.clipEdit = null;
            const mode = ['arrange', 'roll', 'mix', 'audioEdit', 'volumeEdit'].indexOf(view) >= 0 ? view : 'arrange';
            this.arrangeView.hidden = mode !== 'arrange';
            this.rollBox.hidden = mode !== 'roll';
            if (this.rollCloseBtn) this.rollCloseBtn.hidden = mode !== 'roll';
            this.mixerEl.hidden = mode !== 'mix';
            if (this.audioEditView) this.audioEditView.hidden = mode !== 'audioEdit';
            if (this.volumeEditView) this.volumeEditView.hidden = mode !== 'volumeEdit';
            this.strips.style.display = mode === 'arrange' ? '' : 'none';
            this.segMix.classList.toggle('on', mode === 'mix');
            this.root.classList.toggle('roll', mode === 'roll');
            this.syncTrackSelect();
            if (mode === 'mix') this.buildMixer();
            if (mode === 'audioEdit') this.renderAudioClipEditor();
            if (mode === 'volumeEdit') this.renderVolumeEditor();
            this.resizeViews();
            if (mode === 'arrange') this.arrange.render();
            else if (mode === 'roll') this.roll.render();
        }

        toggleViz() {
            if (this.vizOpen) this.closeViz();
            else this.openViz();
        }

        openViz() {
            const el = Widgets.el;
            if (this.vizOpen) return;
            this.vizOpen = true;
            this.vizWidgets = [];
            const layer = el('div', {class: 'gmw-viz-layer'});
            const palette = el('div', {class: 'gmw-viz-palette'});
            const area = el('div', {class: 'gmw-viz-area'});
            const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            svg.setAttribute('class', 'gmw-viz-curves');
            const types = [
                {id: 'system', label: '系统监控（CPU / RAM）'},
                {id: 'wave', label: '霓虹波形'},
                {id: 'spectrum', label: '辉光频谱'},
                {id: 'snow', label: '雪花扩散'},
                {id: 'particles', label: '粒子电平'},
                {id: 'level', label: '脉冲电平'}
            ];
            palette.append(
                el('div', {class: 'gmw-viz-head'}, [
                    el('b', {text: '可视化'}),
                    el('span', {class: 'gmw-grow'}),
                    el('button', {class: 'gmw-mini', text: '收起', onclick: event => {
                        palette.classList.toggle('collapsed');
                        event.currentTarget.textContent = palette.classList.contains('collapsed') ? '展开' : '收起';
                    }})
                ])
            );
            types.forEach(type => {
                const item = el('button', {class: 'gmw-viz-item', text: type.label});
                item.addEventListener('pointerdown', event => {
                    event.preventDefault();
                    try { item.setPointerCapture(event.pointerId); } catch (error) { }
                    const rect = layer.getBoundingClientRect();
                    const widget = this.addVizWidget(type.id, event.clientX - rect.left, event.clientY - rect.top);
                    const move = moveEvent => {
                        widget.x = Math.max(0, moveEvent.clientX - rect.left);
                        widget.y = Math.max(0, moveEvent.clientY - rect.top);
                        widget.el.style.left = widget.x + 'px';
                        widget.el.style.top = widget.y + 'px';
                    };
                    const up = moveEvent => {
                        item.removeEventListener('pointermove', move);
                        item.removeEventListener('pointerup', up);
                        item.removeEventListener('pointercancel', up);
                        void moveEvent;
                    };
                    item.addEventListener('pointermove', move);
                    item.addEventListener('pointerup', up);
                    item.addEventListener('pointercancel', up);
                });
                palette.append(item);
            });
            layer.append(palette, svg, area, el('button', {
                class: 'gmw-viz-exit', text: '退出可视化',
                onclick: () => this.closeViz()
            }));
            this.root.append(layer);
            if (this.closeKeysBtn) {
                this.closeKeysBtn.disabled = true;
                this.closeKeysBtn.classList.add('viz-locked');
            }
            this.vizLayer = layer;
            this.vizArea = area;
            this.vizSvg = svg;
            const saved = (this.state.project.viz || []);
            saved.forEach(item => {
                const type = item.type === 'ring' ? 'snow' : item.type;
                const widget = this.addVizWidget(type, item.x, item.y);
                widget.targetId = item.targetId || 'master';
                if (widget.select) widget.select.value = widget.targetId;
                if (item.collapsed) { widget.collapsed = true; widget.body.style.display = 'none'; }
            });
            this.updateViz();
        }

        closeViz() {
            this.state.project.viz = (this.vizWidgets || []).map(widget => ({
                type: widget.type,
                x: Math.round(widget.x),
                y: Math.round(widget.y),
                collapsed: !!widget.collapsed,
                targetId: widget.targetId || 'master'
            }));
            this.commit();
            if (this.vizLayer) this.vizLayer.remove();
            this.vizLayer = null;
            if (this.closeKeysBtn) {
                this.closeKeysBtn.disabled = false;
                this.closeKeysBtn.classList.remove('viz-locked');
            }
            this.vizOpen = false;
            this.vizWidgets = [];
        }

        addVizWidget(type, x, y) {
            const el = Widgets.el;
            const names = {system: '系统监控', wave: '霓虹波形', spectrum: '辉光频谱', snow: '雪花扩散', particles: '粒子电平', level: '脉冲电平'};
            const widget = {
                id: Core.uid('viz'), type, x: Math.max(160, x), y: Math.max(40, y),
                targetId: 'master'
            };
            const body = el('div', {class: 'gmw-viz-body'});
            const canvas = document.createElement('canvas');
            canvas.className = 'gmw-viz-canvas';
            canvas.width = 300;
            canvas.height = 80;
            const value = el('div', {class: 'gmw-viz-value', text: '—'});
            body.append(canvas, value);
            if (type === 'particles') widget.particles = [];
            const select = el('select', {class: 'gmw-viz-target', onchange: event => { widget.targetId = event.target.value; }});
            select.append(Widgets.option('master', 'MASTER', true));
            this.state.project.tracks.forEach(track => select.append(Widgets.option(track.id, track.name)));
            const head = el('div', {class: 'gmw-viz-widget-head'}, [
                el('span', {class: 'gmw-viz-name', text: names[type]}),
                el('span', {class: 'gmw-grow'}),
                el('button', {class: 'gmw-mini', text: '−', title: '折叠', onclick: () => {
                    widget.collapsed = !widget.collapsed;
                    body.style.display = widget.collapsed ? 'none' : '';
                }}),
                el('button', {class: 'gmw-mini', text: '×', title: '关闭', onclick: () => this.removeVizWidget(widget)})
            ]);
            const node = el('div', {class: 'gmw-viz-widget'}, [
                head, body,
                el('div', {class: 'gmw-viz-foot'}, [select])
            ]);
            node.style.left = widget.x + 'px';
            node.style.top = widget.y + 'px';
            head.addEventListener('pointerdown', event => {
                if (event.target.closest('button, select')) return;
                event.preventDefault();
                try { head.setPointerCapture(event.pointerId); } catch (error) { }
                const startX = event.clientX;
                const startY = event.clientY;
                const originX = widget.x;
                const originY = widget.y;
                const move = moveEvent => {
                    widget.x = Math.max(0, originX + moveEvent.clientX - startX);
                    widget.y = Math.max(0, originY + moveEvent.clientY - startY);
                    node.style.left = widget.x + 'px';
                    node.style.top = widget.y + 'px';
                };
                const up = () => {
                    head.removeEventListener('pointermove', move);
                    head.removeEventListener('pointerup', up);
                    head.removeEventListener('pointercancel', up);
                };
                head.addEventListener('pointermove', move);
                head.addEventListener('pointerup', up);
                head.addEventListener('pointercancel', up);
            });
            widget.el = node;
            widget.body = body;
            widget.canvas = canvas;
            widget.value = value;
            widget.select = select;
            this.vizArea.append(node);
            this.vizWidgets.push(widget);
            this.updateViz();
            return widget;
        }

        removeVizWidget(widget) {
            if (widget.el) widget.el.remove();
            this.vizWidgets = this.vizWidgets.filter(item => item !== widget);
            this.updateViz();
        }

        updateViz() {
            if (!this.vizOpen || !this.vizWidgets) return;
            const frame = Math.min(100, Math.round(((this.frameCost || 0) / 16.7) * 100));
            const mem = typeof performance !== 'undefined' && performance.memory
                ? Math.round(performance.memory.usedJSHeapSize / 1048576) : 0;
            const accent = (this.state.colors && this.state.colors.accent) || '#4ea1ff';
            const analyserFor = targetId => {
                if (targetId === 'master') return this.engine.analyser;
                const bus = this.engine.buses.get(targetId);
                return bus && bus.analyser;
            };
            const buffer = new Uint8Array(256);
            const now = Date.now();

            this.vizWidgets.forEach(widget => {
                widget.body.style.display = widget.collapsed ? 'none' : '';
                const ctx = widget.canvas.getContext('2d');
                const w = widget.canvas.width || 300;
                const h = widget.canvas.height || 80;
                ctx.clearRect(0, 0, w, h);

                if (widget.type === 'system') {
                    const cpu = frame / 100;
                    const ram = Math.min(1, mem / 2048);
                    const gauge = (cx, value, color) => {
                        ctx.lineWidth = 6;
                        ctx.strokeStyle = 'rgba(255,255,255,0.12)';
                        ctx.beginPath();
                        ctx.arc(cx, h / 2, 24, Math.PI * 0.75, Math.PI * 2.25);
                        ctx.stroke();
                        ctx.strokeStyle = color;
                        ctx.shadowColor = color;
                        ctx.shadowBlur = 12;
                        ctx.beginPath();
                        ctx.arc(cx, h / 2, 24, Math.PI * 0.75, Math.PI * 0.75 + Math.PI * 1.5 * Math.max(0.02, value));
                        ctx.stroke();
                        ctx.shadowBlur = 0;
                    };
                    gauge(w * 0.3, cpu, accent);
                    gauge(w * 0.7, ram, '#ffd166');
                    widget.value.textContent = 'CPU ' + frame + '% · RAM ' + mem + ' MB';
                } else if (widget.type === 'wave') {
                    const analyser = analyserFor(widget.targetId);
                    if (!analyser) { widget.value.textContent = '未连接'; return; }
                    analyser.getByteTimeDomainData(buffer);
                    let gradient = null;
                    if (typeof ctx.createLinearGradient === 'function') {
                        gradient = ctx.createLinearGradient(0, 0, w, 0) || null;
                        if (!gradient || !gradient.addColorStop) gradient = null;
                        else { gradient.addColorStop(0, accent);
                        gradient.addColorStop(0.5, '#ffd166');
                        gradient.addColorStop(1, accent);
                        }
                    }
                    ctx.strokeStyle = gradient || accent;
                    ctx.lineWidth = 2;
                    ctx.shadowColor = accent;
                    ctx.shadowBlur = 10;
                    ctx.beginPath();
                    for (let i = 0; i < buffer.length; i += 1) {
                        const px = (i / buffer.length) * w;
                        const py = h / 2 + ((buffer[i] - 128) / 128) * (h / 2 - 4);
                        if (i === 0) ctx.moveTo(px, py);
                        else ctx.lineTo(px, py);
                    }
                    ctx.stroke();
                    ctx.shadowBlur = 0;
                    widget.value.textContent = '';
                } else if (widget.type === 'spectrum') {
                    const analyser = analyserFor(widget.targetId);
                    if (!analyser) { widget.value.textContent = '未连接'; return; }
                    analyser.getByteFrequencyData(buffer);
                    const bins = 48;
                    const bw = w / bins;
                    for (let i = 0; i < bins; i += 1) {
                        const value = buffer[Math.floor((i / bins) * (buffer.length / 2))] / 255;
                        const bh = Math.max(1, value * (h - 4));
                        let gradient = null;
                        if (typeof ctx.createLinearGradient === 'function') {
                            gradient = ctx.createLinearGradient(0, h - bh, 0, h) || null;
                            if (!gradient || !gradient.addColorStop) gradient = null;
                            else { gradient.addColorStop(0, '#ffd166'); gradient.addColorStop(1, accent); }
                        }
                        ctx.fillStyle = gradient || accent;
                        ctx.shadowColor = accent;
                        ctx.shadowBlur = 8;
                        ctx.fillRect(i * bw + 1, h - bh, Math.max(1, bw - 2), bh);
                    }
                    ctx.shadowBlur = 0;
                    widget.value.textContent = '';
                } else if (widget.type === 'snow') {
                    const analyser = analyserFor(widget.targetId);
                    if (!analyser) { widget.value.textContent = '未连接'; return; }
                    analyser.getByteFrequencyData(buffer);
                    let energy = 0;
                    for (let i = 0; i < buffer.length; i += 8) energy += buffer[i] / 255;
                    energy = Math.min(1, energy / (buffer.length / 8));
                    const list = widget.snow || (widget.snow = []);
                    const count = Math.round(1 + energy * 6);
                    for (let i = 0; i < count; i += 1) {
                        const angle = Math.random() * Math.PI * 2;
                        const speed = 0.4 + Math.random() * 1.8;
                        list.push({
                            x: w / 2, y: h / 2,
                            vx: Math.cos(angle) * speed,
                            vy: Math.sin(angle) * speed,
                            size: 2 + Math.random() * 4,
                            spin: Math.random() * Math.PI,
                            life: 1
                        });
                    }
                    for (let i = list.length - 1; i >= 0; i -= 1) {
                        const p = list[i];
                        p.x += p.vx;
                        p.y += p.vy;
                        p.vx *= 0.985;
                        p.vy *= 0.985;
                        p.spin += 0.08;
                        p.life -= 0.014;
                        if (p.life <= 0 || p.x < -10 || p.x > w + 10 || p.y < -10 || p.y > h + 10) {
                            list.splice(i, 1);
                            continue;
                        }
                        ctx.save();
                        ctx.translate(p.x, p.y);
                        ctx.rotate(p.spin);
                        ctx.globalAlpha = Math.max(0, p.life) * 0.9;
                        ctx.strokeStyle = '#dff3ff';
                        ctx.shadowColor = '#9ad8ff';
                        ctx.shadowBlur = 8;
                        ctx.lineWidth = 1;
                        ctx.beginPath();
                        for (let arm = 0; arm < 3; arm += 1) {
                            const a = (arm / 3) * Math.PI;
                            const dx = Math.cos(a) * p.size;
                            const dy = Math.sin(a) * p.size;
                            ctx.moveTo(-dx, -dy);
                            ctx.lineTo(dx, dy);
                        }
                        ctx.stroke();
                        ctx.restore();
                    }
                    widget.value.textContent = '';
                } else if (widget.type === 'particles' || widget.type === 'level') {
                    const analyser = analyserFor(widget.targetId);
                    if (!analyser) { widget.value.textContent = '未连接'; return; }
                    analyser.getByteTimeDomainData(buffer);
                    let peak = 0;
                    for (let i = 0; i < buffer.length; i += 1) peak = Math.max(peak, Math.abs(buffer[i] - 128) / 128);
                    if (widget.type === 'level') {
                        const radius = 10 + peak * 28 + Math.sin(now / 180) * 2;
                        ctx.strokeStyle = accent;
                        ctx.lineWidth = 2;
                        ctx.shadowColor = accent;
                        ctx.shadowBlur = 14;
                        ctx.beginPath();
                        ctx.arc(w / 2, h / 2, radius, 0, Math.PI * 2);
                        ctx.stroke();
                        ctx.globalAlpha = 0.35;
                        ctx.beginPath();
                        ctx.arc(w / 2, h / 2, radius + 8, 0, Math.PI * 2);
                        ctx.stroke();
                        ctx.globalAlpha = 1;
                        ctx.shadowBlur = 0;
                        widget.value.textContent = Math.round(peak * 100) + '%';
                        return;
                    }
                    const list = widget.particles || (widget.particles = []);
                    const count = Math.round(peak * 4);
                    for (let i = 0; i < count; i += 1) {
                        list.push({x: Math.random() * w, y: h, vy: 0.8 + Math.random() * 2.4, life: 1, hue: Math.random() < 0.5 ? accent : '#ffd166'});
                    }
                    for (let i = list.length - 1; i >= 0; i -= 1) {
                        const p = list[i];
                        p.y -= p.vy;
                        p.life -= 0.012;
                        if (p.life <= 0 || p.y < 0) { list.splice(i, 1); continue; }
                        ctx.globalAlpha = Math.max(0, p.life);
                        ctx.fillStyle = p.hue;
                        ctx.shadowColor = p.hue;
                        ctx.shadowBlur = 8;
                        ctx.beginPath();
                        ctx.arc(p.x, p.y, 2, 0, Math.PI * 2);
                        ctx.fill();
                    }
                    ctx.globalAlpha = 1;
                    ctx.shadowBlur = 0;
                    widget.value.textContent = '';
                }
            });
            this.drawVizCurves();
        }

        drawVizCurves() {
            if (!this.vizSvg || !this.vizLayer) return;
            const layerRect = this.vizLayer.getBoundingClientRect();
            const stripsRect = this.strips.getBoundingClientRect();
            const rowH = this.state.rowH || 54;
            const parts = [];
            this.vizWidgets.forEach(widget => {
                const rect = widget.el.getBoundingClientRect();
                const sx = stripsRect.right - layerRect.left - 4;
                const index = widget.targetId === 'master' ? 0 : this.state.project.tracks.findIndex(track => track.id === widget.targetId) + 1;
                const sy = stripsRect.top - layerRect.top + 26 + index * rowH + rowH / 2;
                const wx = rect.left - layerRect.left;
                const wy = rect.top - layerRect.top + rect.height / 2;
                parts.push('<path d="M' + wx + ' ' + wy + ' C ' + (wx - 70) + ' ' + wy + ', ' + (sx - 70) + ' ' + sy + ', ' + sx + ' ' + sy + '" />');
            });
            this.vizSvg.innerHTML = parts.join('');
            this.vizSvg.setAttribute('width', String(this.vizLayer.clientWidth || 800));
            this.vizSvg.setAttribute('height', String(this.vizLayer.clientHeight || 500));
        }

        buildMixer() {
            const el = Widgets.el;
            const project = this.state.project;
            const total = Math.max(0.25, Model.totalBeats(project));
            const wrap = el('div', {class: 'gmw-player'});
            const title = el('div', {class: 'gmw-player-title'});
            title.addEventListener('click', () => { if (this.playing) this.togglePlay(); });
            const artist = el('div', {class: 'gmw-player-artist'});
            const lyrics = el('div', {class: 'gmw-player-lyrics', text: '歌词暂未提供'});
            const preview = el('canvas', {class: 'gmw-player-preview'});
            const fade = el('div', {class: 'gmw-player-fade'});
            const left = el('div', {class: 'gmw-player-left'}, [
                el('div', {class: 'gmw-player-head'}, [title, artist]),
                lyrics
            ]);
            wrap.append(preview, fade, left);
            this.mixerEl.replaceChildren(wrap);
            this.player = {title, artist, lyrics, total, preview};
            this.mixMeters = null;
            this.updatePlayer();
            this.renderPlayerPreview();
        }

        updatePlayer() {
            const player = this.player;
            if (!player) return;
            const project = this.state.project;
            player.title.textContent = project.title || '未命名工程';
            player.artist.textContent = project.author || '未知作者';
            this.renderPlayerPreview();
        }

        renderPlayerPreview() {
            const player = this.player;
            if (!player || !player.preview) return;
            const canvas = player.preview;
            const width = Math.max(120, Math.floor(canvas.clientWidth || 300));
            const height = Math.max(100, Math.floor(canvas.clientHeight || 240));
            const dpr = Math.min(2, window.devicePixelRatio || 1);
            if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
                canvas.width = Math.floor(width * dpr);
                canvas.height = Math.floor(height * dpr);
            }
            const ctx = canvas.getContext('2d');
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            ctx.clearRect(0, 0, width, height);
            ctx.fillStyle = 'rgba(0,0,0,.18)';
            ctx.fillRect(0, 0, width, height);
            const project = this.state.project;
            const total = Math.max(0.25, Model.totalBeats(project));
            const playhead = Core.clamp(Number(this.state.playhead) || 0, 0, total);
            const viewBeats = Math.min(total, Math.max(4, (project.bars || 8) / 2));
            const focusRatio = 0.25;
            const start = Core.clamp(playhead - viewBeats * focusRatio, 0, Math.max(0, total - viewBeats));
            const end = start + viewBeats;
            const tracks = project.tracks || [];
            const pad = 8;
            const laneH = Math.max(12, (height - pad * 2) / Math.max(1, tracks.length));
            const xOf = beat => (beat - start) / Math.max(0.01, end - start) * (width - pad);
            const bpb = project.beatsPerBar || 4;
            ctx.strokeStyle = 'rgba(255,255,255,.08)';
            ctx.lineWidth = 1;
            for (let beat = Math.ceil(start / bpb) * bpb; beat <= end; beat += bpb) {
                const x = xOf(beat);
                ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, height); ctx.stroke();
            }
            tracks.forEach((track, index) => {
                const top = pad + index * laneH;
                ctx.fillStyle = index % 2 ? 'rgba(255,255,255,.025)' : 'rgba(255,255,255,.045)';
                ctx.fillRect(0, top, width, laneH);
                const color = track.color || '#4ea1ff';
                const notes = (track.notes || []).filter(note => note.start + note.dur >= start && note.start <= end);
                if (notes.length) {
                    let low = 127;
                    let high = 0;
                    notes.forEach(note => { low = Math.min(low, note.pitch); high = Math.max(high, note.pitch); });
                    const span = Math.max(12, high - low);
                    notes.forEach(note => {
                        const x = xOf(note.start);
                        const w = Math.max(1.5, (Math.min(note.dur, end - note.start) / Math.max(0.01, end - start)) * (width - pad));
                        const ratio = 1 - (note.pitch - low) / span;
                        const y = top + 3 + ratio * Math.max(1, laneH - 6);
                        ctx.fillStyle = color;
                        ctx.globalAlpha = 0.85;
                        ctx.fillRect(x, y, w, Math.max(1.5, Math.min(4, laneH * 0.16)));
                        ctx.globalAlpha = 1;
                    });
                }
                (track.audio || []).forEach(clip => {
                    if (clip.start + clip.dur < start || clip.start > end) return;
                    const x = xOf(clip.start);
                    const w = Math.max(2, (Math.min(clip.dur, end - clip.start) / Math.max(0.01, end - start)) * (width - pad));
                    ctx.fillStyle = '#f0a04b';
                    ctx.globalAlpha = 0.22;
                    ctx.fillRect(x, top + 3, w, Math.max(1, laneH - 6));
                    const peaks = clip.peaks || [];
                    if (peaks.length) {
                        const mid = top + laneH / 2;
                        const amp = Math.max(1, laneH / 2 - 4);
                        const points = peaks.map((peak, i) => ({
                            x: x + (i / Math.max(1, peaks.length - 1)) * w,
                            peak: peak || 0
                        }));
                        ctx.beginPath();
                        points.forEach((item, i) => {
                            const py = mid - Math.max(0.5, item.peak * amp);
                            if (i === 0) ctx.moveTo(item.x, py); else ctx.lineTo(item.x, py);
                        });
                        for (let i = points.length - 1; i >= 0; i -= 1) ctx.lineTo(points[i].x, mid + Math.max(0.5, points[i].peak * amp));
                        ctx.closePath();
                        ctx.fillStyle = 'rgba(240,160,75,.75)';
                        ctx.fill();
                    }
                    ctx.globalAlpha = 1;
                });
            });
            const x = xOf(playhead);
            ctx.strokeStyle = '#ff6b6b';
            ctx.lineWidth = 1.5;
            ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, height); ctx.stroke();
        }

        sizeMixFaders() {
            if (!this.mixerEl) return;
            this.mixerEl.querySelectorAll('.gmw-fader-wrap').forEach(wrap => {
                const input = wrap.querySelector('.gmw-fader');
                const height = wrap.clientHeight;
                if (input && height > 40) input.style.width = Math.round(height - 8) + 'px';
            });
        }

        selectTrack(id, clip) {
            if (this.state.autoEdit) this.closeAutomation();
            this.state.volumeEdit = null;
            this.state.activeTrackId = id;
            this.state.masterSelected = false;
            this.state.clipSel = clip ? {trackId: id, start: clip.start, end: clip.end, kind: 'notes'} : null;
            if (!clip) this.state.clipEdit = null;
            if (!clip) this.state.clipReady = null;
            this.state.audioSel = null;
            this.buildStrips();
            this.updateMetersSoon();
            this.updateDockContent();
            this.updatePianoActive();
            if (this.state.view === 'mix') this.buildMixer();
            this.arrange.render();
            this.roll.render();
            this.roll.renderVelocity();
            if (this.drawers.fx) this.renderFx();
        }

        openAudioClipEditor(trackId, clipId) {
            const track = this.state.project.tracks.filter(item => item.id === trackId)[0];
            if (!track) return;
            const clip = (track.audio || []).filter(item => item.id === clipId)[0];
            if (!clip) return;
            this.closeDrawers();
            this.state.audioEdit = {trackId, clipId};
            this.state.audioZoom = 1;
            this.state.audioScroll = clip.start;
            this.state.audioSel = {trackId, clipId};
            this.setView('audioEdit');
            this.buildAudioMenu();
            this.renderAudioClipEditor();
        }

        buildAudioMenu() {
            const el = Widgets.el;
            const track = this.state.audioEdit && this.state.project.tracks.filter(item => item.id === this.state.audioEdit.trackId)[0];
            const clip = track && (track.audio || []).filter(item => item.id === this.state.audioEdit.clipId)[0];
            if (!clip) return;
            const row = (label, min, max, step, value, format, handler) => {
                const input = el('input', {type: 'range', min: String(min), max: String(max), step: String(step), value: String(value)});
                const shown = el('span', {class: 'gmw-audio-value', text: format(value)});
                input.addEventListener('input', () => {
                    const next = Number(input.value);
                    shown.textContent = format(next);
                    handler(next);
                    this.refreshAudioPreview();
                    this.renderAudioClipEditor();
                });
                input.addEventListener('change', () => this.commit());
                return el('div', {class: 'gmw-audio-control'}, [el('label', {}, [el('span', {text: label}), shown]), input]);
            };
            const reverse = el('button', {
                class: 'gmw-switch' + (clip.reverse ? ' on' : ''), title: '反转',
                onclick: event => {
                    clip.reverse = !clip.reverse;
                    event.currentTarget.classList.toggle('on', clip.reverse);
                    this.commit();
                    this.refreshAudioPreview();
                    this.renderAudioClipEditor();
                }
            });
            const close = el('button', {class: 'gmw-mini', html: '<span class="gmw-ico close"></span>', title: '返回编曲', onclick: () => {
                this.state.audioEdit = null;
                this.state.audioZoom = 1;
                this.setView('arrange');
            }});
            this.audioMenuEl.replaceChildren(
                el('div', {class: 'gmw-audio-menu-head'}, [el('b', {text: clip.name || 'Audio Clip'}), close]),
                row('音量', 0, 2, 0.01, clip.gain == null ? 1 : clip.gain, value => value.toFixed(2), value => { clip.gain = Core.clamp(value, 0, 2); }),
                row('音调', -24, 24, 1, clip.pitch || 0, value => (value > 0 ? '+' : '') + value + ' 半音', value => { clip.pitch = Math.round(value); }),
                row('速度', 0.25, 4, 0.01, clip.speed || 1, value => value.toFixed(2) + '×', value => { clip.speed = Core.clamp(value, 0.25, 4); }),
                el('div', {class: 'gmw-audio-control gmw-audio-toggle'}, [el('label', {text: '反转'}), reverse])
            );
        }

        refreshAudioPreview(delay) {
            if (!this.playing) {
                this.liveMix();
                return;
            }
            clearTimeout(this.audioParamTimer);
            this.audioParamTimer = setTimeout(() => {
                if (this.playing) this.startPlayback(this.state.playhead);
            }, delay == null ? 70 : delay);
        }

        renderAudioClipEditor() {
            const canvas = this.audioEditCanvas;
            if (!canvas || !this.state.audioEdit) return;
            const track = this.state.project.tracks.filter(item => item.id === this.state.audioEdit.trackId)[0];
            const clip = track && (track.audio || []).filter(item => item.id === this.state.audioEdit.clipId)[0];
            if (!clip) {
                this.state.audioEdit = null;
                this.setView('arrange');
                return;
            }
            const rect = this.audioEditView.getBoundingClientRect();
            const width = Math.max(180, Math.floor((rect.width || 1000) - 220));
            const height = Math.max(160, Math.floor(rect.height || 360));
            const dpr = Math.min(2, window.devicePixelRatio || 1);
            canvas.width = Math.floor(width * dpr);
            canvas.height = Math.floor(height * dpr);
            canvas.style.width = width + 'px';
            canvas.style.height = height + 'px';
            const ctx = canvas.getContext('2d');
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            ctx.clearRect(0, 0, width, height);
            ctx.fillStyle = 'rgba(0,0,0,.12)';
            ctx.fillRect(0, 0, width, height);
            const zoom = Core.clamp(Number(this.state.audioZoom) || 1, 1, 64);
            const visible = Math.max(0.05, (clip.dur || 1) / zoom);
            const maxOrigin = Math.max(clip.start, clip.start + (clip.dur || 1) - visible);
            let origin = Core.clamp(Number(this.state.audioScroll) || clip.start, clip.start, maxOrigin);
            if (this.playing && (this.state.playhead < origin || this.state.playhead > origin + visible)) {
                origin = Core.clamp(this.state.playhead - visible * 0.25, clip.start, maxOrigin);
            }
            this.state.audioScroll = origin;
            const end = origin + visible;
            const xOf = beat => (beat - origin) / Math.max(1e-6, end - origin) * (width - 20) + 10;
            const mid = height / 2;
            const amp = Math.min(mid - 36, 140);
            const bpb = this.state.project.beatsPerBar || 4;
            ctx.strokeStyle = 'rgba(255,255,255,.09)';
            ctx.lineWidth = 1;
            for (let beat = Math.ceil(origin / bpb) * bpb; beat <= end; beat += bpb) {
                const x = xOf(beat);
                ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, height); ctx.stroke();
                ctx.fillStyle = 'rgba(255,255,255,.45)';
                ctx.font = '10px system-ui, sans-serif';
                ctx.fillText(String(Math.round(beat / bpb) + 1), x + 4, 14);
            }
            const peaks = clip.peaks || [];
            const visiblePeaks = [];
            for (let i = 0; i < peaks.length; i += 1) {
                const beat = clip.start + (i / Math.max(1, peaks.length - 1)) * (clip.dur || 1);
                if (beat < origin - 1e-6 || beat > end + 1e-6) continue;
                visiblePeaks.push({x: xOf(beat), peak: peaks[i] || 0});
            }
            if (visiblePeaks.length) {
                ctx.beginPath();
                visiblePeaks.forEach((item, index) => {
                    const pyr = mid - Math.max(0.5, item.peak * amp);
                    if (index === 0) ctx.moveTo(item.x, pyr); else ctx.lineTo(item.x, pyr);
                });
                for (let i = visiblePeaks.length - 1; i >= 0; i -= 1) {
                    const item = visiblePeaks[i];
                    ctx.lineTo(item.x, mid + Math.max(0.5, item.peak * amp));
                }
                ctx.closePath();
                ctx.fillStyle = 'rgba(100,190,255,.45)';
                ctx.fill();
                ctx.strokeStyle = 'rgba(180,225,255,.85)';
                ctx.stroke();
            }
            ctx.strokeStyle = 'rgba(255,255,255,.12)';
            ctx.beginPath(); ctx.moveTo(10, mid); ctx.lineTo(width - 10, mid); ctx.stroke();
            ctx.fillStyle = 'rgba(255,255,255,.8)';
            ctx.font = '11px system-ui, sans-serif';
            ctx.fillText((track.name || '') + ' · ' + (clip.name || '音频'), 12, 34);
            ctx.fillText('音调 ' + (clip.pitch || 0) + ' 半音 · 速度 ' + (clip.speed || 1).toFixed(2) + '× · ' + (clip.reverse ? '反转' : '正常'), 12, 52);
            const px = xOf(this.state.playhead || 0);
            if (px >= 10 && px <= width - 10) {
                ctx.strokeStyle = '#ff6b6b';
                ctx.lineWidth = 1.5;
                ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, height); ctx.stroke();
            }
        }

        openClip(id, clip, kind) {
            this.selectTrack(id, clip);
            if (kind === 'audio' && clip) {
                this.openAudioClipEditor(id, clip.id);
                return;
            }
            if (clip && kind !== 'audio') {
                this.state.scrollBeat = Math.max(0, clip.start);
                this.state.clipEdit = {trackId: id, start: clip.start, end: clip.end, clipId: clip.id || null, regionId: clip.region ? clip.id : null};
                const notes = (clip.notes || []).filter(note => note.start >= clip.start - 1e-6 && note.start < clip.end - 1e-6);
                if (notes.length) {
                    const top = Math.max.apply(null, notes.map(note => note.pitch));
                    const low = Math.min.apply(null, notes.map(note => note.pitch));
                    const span = Math.max(1, top - low);
                    this.roll.state.topPitch = Core.clamp(top + Math.ceil(span * 0.2) + 1, this.roll.visiblePitches, 127);
                }
                this.setView('roll', true);
            } else {
                this.setView('roll');
            }
        }


        adoptEditedNotes() {
            const edit = this.state.clipEdit;
            if (!edit || !edit.clipId) return;
            const track = this.state.project.tracks.filter(item => item.id === edit.trackId)[0];
            if (!track) return;
            let adopted = false;
            track.notes.forEach(note => {
                if (note.clipId) return;
                if (note.start >= edit.start - 1e-6 && note.start < edit.end - 1e-6) {
                    note.clipId = edit.clipId;
                    adopted = true;
                }
            });
            if (adopted) this.arrange.render();
        }

        adoptNewNote(note) {
            const edit = this.state.clipEdit;
            if (!edit || !edit.clipId || !note) return;
            const track = this.state.project.tracks.filter(item => item.id === edit.trackId)[0];
            if (!track) return;
            const bpb = this.state.project.beatsPerBar || 4;
            const barStart = Math.floor(note.start / bpb) * bpb;
            const barEnd = Math.ceil((note.start + note.dur) / bpb) * bpb;
            note.clipId = edit.clipId;
            const region = (track.clipRegions || []).filter(item => item.id === edit.clipId)[0];
            if (region) {
                region.start = Math.min(region.start, barStart);
                region.end = Math.max(region.end, barEnd);
            }
            edit.start = Math.min(edit.start, barStart);
            edit.end = Math.max(edit.end, barEnd);
            this.state.clipSel = {trackId: track.id, start: edit.start, end: edit.end, kind: 'notes'};
            this.arrange.render();
            if (this.roll) this.roll.render();
        }

        buildStrips() {
            const el = Widgets.el;
            const project = this.state.project;
            const expanded = this.state.stripsExpanded;
            this.strips.classList.toggle('collapsed', !expanded);
            this.strips.replaceChildren();
            this.meters = new Map();

            const head = el('div', {class: 'gmw-strips-head', style: 'height:' + Arrange.RULER_H + 'px'}, [
                expanded ? el('span', {class: 'gmw-strips-title', text: '轨道'}) : null
            ]);

            this.stripList = el('div', {class: 'gmw-strip-list'});

            const masterMeter = el('div', {class: 'gmw-meter'}, [el('i')]);
            this.meters.set('master', masterMeter.firstChild);
            const masterVol = el('input', {
                type: 'range', min: '0', max: '100', step: '1', value: String(Math.round(project.master.vol * 100)),
                oninput: event => {
                    project.master.vol = Number(event.target.value) / 100;
                    if (this.engine.master) this.engine.master.gain.value = project.master.vol;
                },
                onchange: () => this.commit()
            });
            const masterPan = el('input', {
                type: 'range', class: 'gmw-mix-pan', min: '-100', max: '100', step: '1',
                value: String(Math.round((project.master.pan || 0) * 100)), title: '主输出声像',
                oninput: event => {
                    project.master.pan = Number(event.target.value) / 100;
                    if (this.engine.masterPanner && this.engine.masterPanner.pan) {
                        this.engine.masterPanner.pan.value = project.master.pan;
                    }
                },
                onchange: () => this.commit()
            });
            const masterIcon = el('span', {
                class: 'gmw-strip-icon', style: 'color:' + (this.state.colors.accent || '#4ea1ff'), html: BARS_ICON,
                title: '显示 / 收起通道条'
            });
            masterIcon.addEventListener('click', event => {
                event.stopPropagation();
                this.toggleStripsByIcon();
            });
            const masterRow = el('div', {
                class: 'gmw-strip' + (this.state.masterSelected ? ' active' : ''),
                style: 'height:' + (this.state.rowH || Arrange.ROW_H) + 'px',
                onclick: event => {
                    if (event.target.tagName === 'INPUT' || event.target.tagName === 'BUTTON') return;
                    this.selectMaster();
                }
            }, [
                masterIcon,
                el('div', {class: 'gmw-strip-detail'}, [
                    el('div', {class: 'gmw-strip-top'}, [
                        el('b', {style: 'font-size:10px;flex:1;letter-spacing:.04em', text: 'MASTER'})
                    ]),
                    el('div', {class: 'gmw-strip-bottom'}, [masterPan, masterVol, masterMeter])
                ])
            ]);
            this.stripList.append(masterRow);

            project.tracks.forEach(track => {
                const isAlias = track.channelId && track.channelId !== track.id;
                if (isAlias) {
                    const aliasMarker = el('span', {class: 'gmw-track-marker', title: '显示 / 收起乐器栏'});
                    aliasMarker.addEventListener('click', event => {
                        event.stopPropagation();
                        this.toggleStripsByIcon();
                    });
                    const aliasRow = el('div', {
                        class: 'gmw-strip alias' + (track.id === this.state.activeTrackId ? ' active' : ''),
                        style: 'height:' + (this.state.rowH || Arrange.ROW_H) + 'px',
                        onclick: () => this.selectTrack(track.id, null)
                    }, [
                        aliasMarker,
                        el('div', {class: 'gmw-strip-detail'}, [
                            el('div', {class: 'gmw-strip-top'}, [
                                el('span', {style: 'font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:right;flex:1', text: track.name})
                            ])
                        ])
                    ]);
                    let aliasTimer = null;
                    let aliasX = 0;
                    let aliasY = 0;
                    aliasRow.addEventListener('pointerdown', event => {
                        if (event.target.closest('input, button, select')) return;
                        aliasX = event.clientX;
                        aliasY = event.clientY;
                        aliasTimer = setTimeout(() => {
                            aliasTimer = null;
                            this.openTrackMenu(track, aliasX, aliasY);
                        }, 460);
                    });
                    aliasRow.addEventListener('pointermove', event => {
                        if (aliasTimer && Math.hypot(event.clientX - aliasX, event.clientY - aliasY) > 12) {
                            clearTimeout(aliasTimer);
                            aliasTimer = null;
                        }
                    });
                    ['pointerup', 'pointercancel', 'pointerleave'].forEach(type => {
                        aliasRow.addEventListener(type, () => {
                            if (aliasTimer) clearTimeout(aliasTimer);
                            aliasTimer = null;
                        });
                    });
                    this.stripList.append(aliasRow);
                    return;
                }
                const trackIcon = el('span', {
                    class: 'gmw-strip-icon', style: 'color:' + track.color, html: iconFor(track.inst, Model.trackType(track)),
                    title: '显示 / 收起通道条'
                });
                trackIcon.addEventListener('click', event => {
                    event.stopPropagation();
                    if (!this.state.stripsExpanded) this.selectTrack(track.id, null);
                    this.toggleStripsByIcon();
                });
                const meter = el('div', {class: 'gmw-meter'}, [el('i')]);
                this.meters.set(track.id, meter.firstChild);

                const disconnectedTracks = Model.disconnectedTrackIds(project);
                const isDisconnected = disconnectedTracks.has(track.id);
                const failedSolo = Model.soloFailureIds(project).has(track.id) && !isDisconnected;
                const routeMessages = Model.routeErrors(project).filter(message => message.indexOf(track.name + '：') === 0);
                const name = el('input', {
                    class: 'name', value: track.name, maxlength: '24',
                    onchange: event => {
                        track.name = event.target.value.slice(0, 24) || '轨道';
                        this.commit();
                        this.arrange.render();
                        this.syncTrackSelect();
                    }
                });

                const solo = el('button', {
                    class: 'gmw-solo' + (track.solo ? ' on' : ''), text: 'Solo', title: '独奏',
                    onclick: event => {
                        track.solo = !track.solo;
                        event.currentTarget.classList.toggle('on', track.solo);
                        this.engine.sync(project);
                        this.commit();
                        if (this.playing) this.startPlayback(this.state.playhead);
                        this.buildStrips();
                        this.arrange.render();
                    }
                });

                const power = el('button', {
                    class: 'gmw-switch' + (track.mute ? '' : ' on'), title: '开关',
                    onclick: event => {
                        track.mute = !track.mute;
                        event.currentTarget.classList.toggle('on', !track.mute);
                        this.engine.sync(project);
                        this.commit();
                        this.arrange.render();
                    }
                });

                const pan = el('input', {
                    type: 'range', class: 'gmw-mix-pan', min: '-100', max: '100', step: '1',
                    value: String(Math.round(track.pan * 100)), title: '声像',
                    oninput: event => {
                        track.pan = Number(event.target.value) / 100;
                        this.touchParam('pan');
                        this.liveMix();
                    },
                    onchange: () => this.commit()
                });

                const vol = el('input', {
                    type: 'range', class: 'gmw-strip-vol', min: '0', max: '120', step: '1', value: String(Math.round(track.vol * 100)),
                    oninput: event => {
                        track.vol = Number(event.target.value) / 100;
                        this.touchParam('vol');
                        this.liveMix();
                    },
                    onchange: () => this.commit()
                });

                const strip = el('div', {
                    class: 'gmw-strip' + (track.id === this.state.activeTrackId && !this.state.masterSelected && !this.state.autoEdit ? ' active' : ''),
                    style: 'height:' + (this.state.rowH || Arrange.ROW_H) + 'px',
                    onclick: event => {
                        if (event.target.tagName === 'INPUT' || event.target.tagName === 'BUTTON') return;
                        if (event.target.closest && event.target.closest('.gmw-knob')) return;
                        if (!this.state.stripsExpanded) this.setStripsExpanded(true);
                        this.selectTrack(track.id, null);
                    }
                }, [
                    trackIcon,
                    el('div', {class: 'gmw-strip-detail'}, [
                        el('div', {class: 'gmw-strip-top'}, [
                            name,
                            isDisconnected ? el('button', {
                                class: 'gmw-strip-error', text: 'disconnected', title: '查看连接错误',
                                onclick: event => {
                                    event.stopPropagation();
                                    this.notifyError(routeMessages.join('\n'));
                                }
                            }) : null,
                            failedSolo ? el('span', {class: 'gmw-strip-warn', text: 'failed to solo'}) : null,
                            power
                        ]),
                        el('div', {class: 'gmw-strip-bottom'}, [solo, pan, vol, meter])
                    ])
                ]);
                let holdTimer = null;
                let holdX = 0;
                let holdY = 0;
                strip.addEventListener('pointerdown', event => {
                    if (event.target.closest('input, button, select, .gmw-knob')) return;
                    holdX = event.clientX;
                    holdY = event.clientY;
                    holdTimer = setTimeout(() => {
                        holdTimer = null;
                        this.openChannelMenu(track, holdX, holdY);
                    }, 460);
                });
                strip.addEventListener('pointermove', event => {
                    if (!holdTimer) return;
                    if (Math.hypot(event.clientX - holdX, event.clientY - holdY) > 12) {
                        clearTimeout(holdTimer);
                        holdTimer = null;
                    }
                });
                ['pointerup', 'pointercancel', 'pointerleave'].forEach(type => {
                    strip.addEventListener(type, () => {
                        if (holdTimer) clearTimeout(holdTimer);
                        holdTimer = null;
                    });
                });
                this.stripList.append(strip);
                const inlineVolume = new Set(Model.inlineVolumeAutos(track).map(auto => auto.id));
                (track.automation || []).forEach(auto => {
                    if (inlineVolume.has(auto.id)) return;
                    const subRow = el('div', {
                        class: 'gmw-strip gmw-strip-sub' + (this.state.autoEdit && this.state.autoEdit.id === auto.id ? ' active' : ''),
                        style: 'height:' + (this.state.rowH || Arrange.ROW_H) + 'px'
                    }, [
                        el('span', {class: 'gmw-track-marker'}),
                        el('div', {class: 'gmw-strip-detail'}, [
                            el('div', {class: 'gmw-strip-top'}, [
                                el('span', {style: 'font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:right;flex:1', text: '[自动化:' + (auto.name || auto.target) + ']'})
                            ])
                        ])
                    ]);
                    let subHold = null;
                    let subX = 0;
                    let subY = 0;
                    let subLong = false;
                    subRow.addEventListener('pointerdown', event => {
                        subX = event.clientX;
                        subY = event.clientY;
                        subLong = false;
                        subHold = setTimeout(() => {
                            subHold = null;
                            subLong = true;
                            this.showMenu(subRow, [
                                {label: '编辑自动化', action: () => this.openAutomation(track.id, auto.id)},
                                {label: '删除自动化', action: () => {
                                    track.automation = track.automation.filter(item => item.id !== auto.id);
                                    this.commit();
                                    this.refreshAll();
                                    this.flash('已删除自动化');
                                }},
                                {sep: true},
                                {label: '通道设置', disabled: true},
                                {label: '插入通道（换乐器）', disabled: true},
                                {label: '克隆通道', disabled: true},
                                {label: '添加轨道（同通道）', disabled: true},
                                {label: '另存为 MIDI', disabled: true},
                                {label: '导入 MIDI 轨道', disabled: true},
                                {label: '删除通道', disabled: true}
                            ]);
                        }, 480);
                    });
                    subRow.addEventListener('pointermove', event => {
                        if (subHold && Math.hypot(event.clientX - subX, event.clientY - subY) > 12) {
                            clearTimeout(subHold);
                            subHold = null;
                        }
                    });
                    ['pointerup', 'pointercancel', 'pointerleave'].forEach(type => subRow.addEventListener(type, () => {
                        if (subHold) clearTimeout(subHold);
                        subHold = null;
                    }));
                    subRow.addEventListener('click', event => {
                        if (subLong) { subLong = false; event.preventDefault(); return; }
                        this.selectTrack(track.id, null);
                        this.openAutomation(track.id, auto.id);
                    });
                    this.stripList.append(subRow);
                });
            });

            this.stripList.append(el('button', {
                class: 'gmw-add-track', title: '新乐器', html: '<span class="gmw-ico plus"></span>',
                onclick: () => this.openInstrumentPicker({type: 'add'})
            }));
            this.strips.append(head, this.stripList);
            this.stripList.scrollTop = this.state.aScrollY || 0;
            this.syncStripPadding();
            this.soloWarningSignature = this.soloWarningState();
        }

        soloWarningState() {
            const project = this.state.project;
            if (!project) return '';
            return Array.from(Model.soloFailureIds(project)).sort().join(',') + '|' +
                Array.from(Model.disconnectedTrackIds(project)).sort().join(',');
        }

        checkSoloWarnings() {
            if (!this.root || !this.state.project) return;
            const signature = this.soloWarningState();
            if (signature === this.soloWarningSignature) return;
            this.buildStrips();
        }

        fullscreenElement() {
            const doc = document;
            return doc.fullscreenElement || doc.webkitFullscreenElement || null;
        }

        async toggleFullscreen() {
            const doc = document;
            const target = doc.documentElement;
            const active = this.fullscreenElement();
            try {
                if (!active) {
                    const request = target.requestFullscreen || target.webkitRequestFullscreen || target.mozRequestFullScreen;
                    if (!request) {
                        this.flash('这个浏览器或宿主不支持全屏（可能被 iframe 限制）');
                        return;
                    }
                    await request.call(target);
                } else {
                    const exit = doc.exitFullscreen || doc.webkitExitFullscreen || doc.mozCancelFullScreen;
                    if (exit) await exit.call(doc);
                }
            } catch (error) {
                this.flash('全屏被拒绝：' + ((error && error.message) || '宿主不允许'));
            }
            this.syncFullscreenButton();
        }

        setPlayIcon(playing) {
            if (this.player) this.updatePlayer();
            if (!this.playBtn) return;
            this.playBtn.innerHTML = '<span class="gmw-ico ' + (playing ? 'pause' : 'play') + '"></span>';
            this.playBtn.classList.toggle('on', playing);
        }

        syncFullscreenButton() {
            if (!this.fullBtn) return;
            const active = !!this.fullscreenElement();
            this.fullBtn.classList.toggle('on', active);
            this.fullBtn.title = active ? '退出全屏' : '全屏';
        }

        setStripsExpanded(value, user) {
            this.state.stripsExpanded = !!value;
            if (user !== false) this.state.stripsUserToggled = true;
            this.buildStrips();
            this.resizeViews();
        }

        selectMaster() {
            this.state.masterSelected = true;
            this.state.keysOn = false;
            this.state.clipSel = null;
            this.buildStrips();
            this.updateDockContent();
            this.updatePianoActive();
            if (this.state.view === 'mix') this.buildMixer();
            this.arrange.render();
            this.updateCounter();
            this.openDrawer('fx');
        }

        startMeters() {
            this.stopMeters();
            const buffer = new Uint8Array(256);
            this.meterTimer = setInterval(() => {
                if (!this.playing) this.frameCost = (this.frameCost || 0) * 0.9;
                this.updateViz();
                if (!this.engine.ac) return;
                const busLevel = id => {
                    const bus = this.engine.buses.get(id);
                    if (!bus || !bus.analyser) return 0;
                    try {
                        bus.analyser.getByteTimeDomainData(buffer);
                        let peak = 0;
                        for (let i = 0; i < buffer.length; i += 1) {
                            peak = Math.max(peak, Math.abs(buffer[i] - 128) / 128);
                        }
                        return Math.min(1, peak * 1.8);
                    } catch (error) {
                        return 0;
                    }
                };
                this.state.project.tracks.forEach(track => {
                    const level = Math.round(busLevel(track.id) * 100) + '%';
                    const fill = this.meters.get(track.id);
                    if (fill) fill.style.height = level;
                    const mixFill = this.mixMeters && this.mixMeters.get(track.id);
                    if (mixFill) mixFill.style.height = level;
                });
                if (this.mixMeters) {
                    const masterFill = this.mixMeters.get('master');
                    if (masterFill && this.engine.analyser) {
                        try {
                            this.engine.analyser.getByteTimeDomainData(buffer);
                            let peak = 0;
                            for (let i = 0; i < buffer.length; i += 1) peak = Math.max(peak, Math.abs(buffer[i] - 128) / 128);
                            masterFill.style.height = Math.round(Math.min(1, peak * 1.8) * 100) + '%';
                        } catch (error) { }
                    }
                }
                if ((this.masterMeterEl || this.windowParts.size) && this.engine.analyser) {
                    try {
                        this.engine.analyser.getByteTimeDomainData(buffer);
                        let peak = 0;
                        for (let i = 0; i < buffer.length; i += 1) peak = Math.max(peak, Math.abs(buffer[i] - 128) / 128);
                        const level = Math.round(Math.min(1, peak * 1.8) * 100) + '%';
                        if (this.masterMeterEl) this.masterMeterEl.style.height = level;
                        this.windowParts.forEach(part => { if (part.view?.masterMeterEl) part.view.masterMeterEl.style.height = level; });
                    } catch (error) { }
                }
            }, 90);
            void buffer;
        }

        stopMeters() {
            if (this.meterTimer) clearInterval(this.meterTimer);
            this.meterTimer = null;
        }

        updateMetersSoon() {
        }


        togglePlay() {
            if (this.playing) {
                this.cancelPendingPlay();
                this.engine.stop(false);
                this.playing = false;
                this.stopFrame();
                this.setPlayIcon(false);
                if (this.piano) this.piano.setActive(new Map());
                return;
            }
            const loop = this.state.loop;
            let from = this.state.playhead >= Model.totalBeats(this.state.project) ? 0 : this.state.playhead;
            if (loop && loop.on && (from < loop.start - 1e-6 || from >= loop.end - 1e-6)) from = loop.start;
            this.startPlayback(from);
        }

        missingSamples() {
            const missing = [];
            this.state.project.tracks.forEach(track => {
                (track.audio || []).forEach(clip => {
                    if (clip.sampleId && !this.engine.buffers.has(clip.sampleId) && missing.indexOf(clip.sampleId) < 0) {
                        missing.push(clip.sampleId);
                    }
                });
            });
            return missing;
        }

        cancelPendingPlay() {
            this.playRequest = (this.playRequest || 0) + 1;
        }

        startPlayback(fromBeat) {
            const request = (this.playRequest || 0) + 1;
            this.playRequest = request;
            const go = () => {
                if (request !== this.playRequest) return;
                this.beginPlay(fromBeat);
            };
            if (this.missingSamples().length) {
                this.engine.loadSamples(this.state.project).then(go).catch(go);
                return;
            }
            go();
        }

        beginPlay(fromBeat) {
            try {
                this.engine.ensure();
            } catch (error) {
                this.flash('这个浏览器不能播放音频：' + error.message);
                return;
            }
            this.engine.metronome = this.metronomeOn;
            this.engine.onTick = beat => { this.state.playhead = beat; };
            this.engine.onEnd = beat => {
                this.playing = false;
                this.stopFrame();
                this.state.playhead = beat || 0;
                if (this.piano) this.piano.setActive(new Map());
                this.setPlayIcon(false);
                this.renderPlayhead();
            };
            this.engine.play(this.state.project, fromBeat, this.state.loop, {metronome: this.metronomeOn});
            this.playing = true;
            this.setPlayIcon(true);
            this.startFrame();
        }

        startFrame() {
            this.stopFrame();
            const tick = time => {
                if (!this.playing) return;
                this.state.playhead = this.engine.position();
                this.updatePianoActive();
                if (time - this.lastFrame > 32) {
                    this.lastFrame = time;
                    const started = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
                    this.renderPlayhead();
                    const cost = ((typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now()) - started;
                    this.frameCost = (this.frameCost || 0) * 0.85 + cost * 0.15;
                }
                this.raf = requestAnimationFrame(tick);
            };
            this.raf = requestAnimationFrame(tick);
        }

        updatePianoActive() {
            const beat = this.state.playhead || 0;
            const map = new Map();
            const track = this.activeTrack();
            const hidden = this.state.masterSelected || !!this.state.autoEdit;
            if (track && !hidden && !track.mute) {
                track.notes.forEach(note => {
                    if (beat >= note.start - 1e-6 && beat < note.start + note.dur && !map.has(note.pitch)) {
                        map.set(note.pitch, track.color || (this.state.colors.accent || '#4ea1ff'));
                    }
                });
            }
            if (this.piano) this.piano.setActive(map);
            if (this.padEls && this.state.dockKind === 'pads') {
                this.padEls.forEach((pad, pitch) => pad.classList.toggle('on', map.has(pitch)));
            }
        }

        renderPlayhead() {
            const now = Date.now();
            this.updatePianoActive();
            if (this.state.view === 'audioEdit') {
                this.renderAudioClipEditor();
            } else if (this.state.view === 'volumeEdit') {
                this.renderVolumeEditor();
            } else if (this.state.view === 'mix') {
                this.updatePlayer();
            } else if (this.state.view === 'arrange') {
                this.arrange.follow(this.state.playhead);
                if (!this.lastArrangePaint || now - this.lastArrangePaint > 55) {
                    this.lastArrangePaint = now;
                    this.arrange.render();
                }
            } else {
                this.roll.state.playhead = this.state.playhead;
                this.roll.render();
            }
            this.updateCounter();
        }

        stopFrame() {
            if (this.raf) cancelAnimationFrame(this.raf);
            this.raf = null;
        }

        rewind() {
            this.seek(this.state.loop.on ? this.state.loop.start : 0);
        }

        seek(beat) {
            this.state.playhead = Math.max(0, beat);
            this.updatePianoActive();
            if (this.playing) this.startPlayback(this.state.playhead);
            if (this.state.view === 'arrange') this.arrange.render();
            else if (this.state.view === 'audioEdit') this.renderAudioClipEditor();
            else if (this.state.view === 'volumeEdit') this.renderVolumeEditor();
            else if (this.state.view === 'mix') {
                if (this.player) this.updatePlayer();
            } else this.roll.render();
            this.updateCounter();
        }

        toggleMetronome() {
            this.metronomeOn = !this.metronomeOn;
            if (this.metroBtn) this.metroBtn.classList.toggle('on', this.metronomeOn);
            this.syncMetroButton();
            this.engine.metronome = this.metronomeOn;
        }

        rulerTap(beat) {
            if (this.playing) {
                this.togglePlay();
                return;
            }
            this.seek(beat);
        }

        setLoopPoint(start, end) {
            const loop = this.state.loop;
            if (start != null) loop.start = Math.max(0, start);
            if (end != null) loop.end = Math.max(0, end);
            if (loop.end <= loop.start + 0.25) loop.end = loop.start + this.state.project.beatsPerBar;
            loop.end = Math.min(loop.end, Model.totalBeats(this.state.project));
            loop.on = true;
            this.arrange.render();
            this.roll.render();
            this.flash('循环：' + Core.formatBeat(loop.start, this.state.project.beatsPerBar) +
                ' → ' + Core.formatBeat(loop.end, this.state.project.beatsPerBar));
        }

        syncDockButtons() {
            if (this.closeKeysBtn) this.closeKeysBtn.hidden = !!this.pianoRoot || !this.state.dockOpen;
            if (this.dockOpenBtn) this.dockOpenBtn.hidden = this.state.dockOpen;
        }

        setDockOpen(open) {
            this.state.dockOpen = !!open;
            this.dockEl.hidden = !open;
            this.syncDockButtons();
            if (!open) {
                this.state.keysOn = false;
                this.keysBox.hidden = true;
                this.padsBox.hidden = true;
                this.audioBox.hidden = true;
            } else {
                if (this.state.dockKind !== 'none') this.state.keysOn = true;
                this.updateDockContent();
                if (this.state.keysOn) this.setKeyboardHeight(this.state.keysH);
            }
            this.resizeViews();
        }

        setKeysVisible(visible) {
            if (visible && (!this.state.dockOpen || this.state.dockKind === 'none')) return;
            this.state.keysOn = !!visible;
            this.updateDockContent();
            this.resizeViews();
        }

        toggleKeyboard() {
            this.setKeysVisible(!this.state.keysOn);
        }

        updateDockContent() {
            const track = this.activeTrack();
            const none = this.state.masterSelected || !!this.state.autoEdit || !track;
            let kind = 'piano';
            if (none) kind = 'none';
            else if (Model.trackType(track) === 'audio') kind = 'audio';
            else if (Model.trackType(track) === 'effect') kind = 'none';
            else if (Engine.isDrumInst(track.inst)) kind = 'pads';
            this.state.dockKind = kind;
            if (kind === 'pads') this.buildPads();
            if (kind === 'audio') this.buildAudioDock();
            const showKeys = kind === 'piano' && this.state.keysOn;
            const showPads = kind === 'pads' && this.state.keysOn;
            const showAudio = kind === 'audio';
            this.keysBox.hidden = !showKeys;
            this.padsBox.hidden = !showPads;
            this.audioBox.hidden = !showAudio;
            this.dockEl.classList.toggle('no-content', kind === 'none');
            if (showKeys) this.piano.resize();
            if (showPads) this.syncPadsHeight();
        }

        syncPadsHeight() {
            if (this.padsBox) this.padsBox.style.height = Math.max(32, this.state.keysH) + 'px';
        }

        buildAudioDock() {
            const el = Widgets.el;
            const track = this.activeTrack();
            if (!track) return;
            const clips = track.audio || [];
            const list = el('div', {class: 'gmw-audio-clips'});
            clips.forEach(clip => {
                list.append(el('button', {
                    class: 'gmw-audio-clip',
                    text: clip.name + ' · ' + (clip.dur || 0).toFixed(2) + ' 拍',
                    onclick: () => {
                        this.state.audioSel = {trackId: track.id, clipId: clip.id};
                        this.arrange.render();
                    }
                }));
            });
            if (!clips.length) list.append(el('span', {class: 'gmw-hint', text: '还没有音频片段'}));
            this.audioBox.replaceChildren(
                el('div', {class: 'gmw-audio-head'}, [el('b', {text: 'Audio Clip Track'})]),
                list
            );
            this.audioBox.style.height = Math.max(32, this.state.keysH) + 'px';
        }

        buildPads() {
            const el = Widgets.el;
            const track = this.activeTrack();
            if (!track) return;
            const defaults = Model.DRUM_LAYOUT.map(item => item.pitch);
            const order = (track.drumPads && track.drumPads.length) ? track.drumPads.slice() : defaults;
            this.padEls = new Map();
            const grid = el('div', {class: 'gmw-pad-grid'});
            let dragging = null;

            order.forEach(pitch => {
                const pad = el('button', {
                    class: 'gmw-pad',
                    title: Core.midiName(pitch),
                    'data-pitch': String(pitch)
                }, [el('span', {class: 'gmw-pad-name', text: Model.DRUM_NAMES[pitch] || Core.midiName(pitch)})]);
                this.padEls.set(pitch, pad);

                let timer = null;
                let sampleTimer = null;
                let holdMenu = false;
                let start = null;
                pad.addEventListener('pointerdown', event => {
                    start = {x: event.clientX, y: event.clientY};
                    holdMenu = false;
                    timer = setTimeout(() => {
                        timer = null;
                        dragging = pitch;
                        pad.classList.add('dragging');
                    }, 320);
                    sampleTimer = setTimeout(() => { holdMenu = true; }, 540);
                });
                pad.addEventListener('pointermove', event => {
                    if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 12) {
                        if (timer) { clearTimeout(timer); timer = null; }
                        if (sampleTimer) { clearTimeout(sampleTimer); sampleTimer = null; }
                        holdMenu = false;
                    }
                });
                const finish = event => {
                    if (timer) {
                        clearTimeout(timer);
                        timer = null;
                    }
                    if (sampleTimer) {
                        clearTimeout(sampleTimer);
                        sampleTimer = null;
                    }
                    if (holdMenu && event.type === 'pointerup') {
                        holdMenu = false;
                        dragging = null;
                        pad.classList.remove('dragging');
                        this.openPadMenu(track, pitch, event.clientX, event.clientY);
                        return;
                    }
                    if (dragging === pitch) {
                        dragging = null;
                        pad.classList.remove('dragging');
                        const target = document.elementFromPoint ? document.elementFromPoint(event.clientX, event.clientY) : null;
                        const targetPad = target && target.closest ? target.closest('.gmw-pad') : null;
                        const targetPitch = targetPad ? Number(targetPad.getAttribute('data-pitch')) : null;
                        if (targetPitch && targetPitch !== pitch) this.swapPads(track, pitch, targetPitch);
                        return;
                    }
                    if (event.type === 'pointerup') this.audition(track, pitch);
                };
                pad.addEventListener('pointerup', finish);
                pad.addEventListener('pointercancel', finish);
                grid.append(pad);
            });
            this.padsBox.replaceChildren(grid);
            this.syncPadsHeight();
        }

        openPadMenu(track, pitch, clientX, clientY) {
            const el = Widgets.el;
            const menu = el('div', {class: 'gmw-clip-menu'});
            const add = (label, handler, disabled) => menu.append(el('button', {
                class: 'gmw-clip-item' + (disabled ? ' disabled' : ''), text: label,
                onclick: () => {
                    if (disabled) return;
                    menu.remove();
                    handler();
                }
            }));
            const hasSample = !!(track.drumSamples && track.drumSamples[pitch]);
            add('指定采样…', () => this.pickPadSample(track, pitch));
            add('恢复合成音色', () => {
                if (track.drumSamples) delete track.drumSamples[pitch];
                this.commit();
                this.refreshAll();
                this.flash('已恢复合成鼓音');
            }, !hasSample);
            this.root.append(menu);
            this.armMenu(menu);
            const rect = this.root.getBoundingClientRect();
            menu.style.left = Core.clamp(clientX - rect.left, 6, Math.max(6, rect.width - 160)) + 'px';
            menu.style.top = Core.clamp(clientY - rect.top, 6, Math.max(6, rect.height - 120)) + 'px';
        }

        pickPadSample(track, pitch) {
            const input = document.createElement('input');
            input.type = 'file';
            input.accept = 'audio/*';
            input.style.display = 'none';
            input.addEventListener('change', async () => {
                const file = input.files && input.files[0];
                input.remove();
                if (!file) return;
                try {
                    const bytes = new Uint8Array(await file.arrayBuffer());
                    const id = 'drum-' + Date.now().toString(36) + '-' + Math.round(Math.random() * 1e6).toString(36);
                    await Samples.put(id, bytes, file.name);
                    const ac = this.engine.ensure();
                    const buffer = await new Promise(resolve => {
                        try {
                            ac.decodeAudioData(bytes.buffer.slice(0), resolve, () => resolve(null));
                        } catch (error) {
                            resolve(null);
                        }
                    });
                    if (buffer) this.engine.buffers.set(id, buffer);
                    if (!track.drumSamples) track.drumSamples = {};
                    track.drumSamples[pitch] = id;
                    this.commit();
                    this.refreshAll();
                    this.flash('已给 ' + pitch + ' 号鼓垫指定采样');
                } catch (error) {
                    this.flash('采样导入失败');
                }
            });
            document.body.append(input);
            input.click();
        }

        swapPads(track, fromPitch, toPitch) {
            const defaults = Model.DRUM_LAYOUT.map(item => item.pitch);
            const order = (track.drumPads && track.drumPads.length) ? track.drumPads.slice() : defaults.slice();
            const a = order.indexOf(fromPitch);
            const b = order.indexOf(toPitch);
            if (a < 0 || b < 0) return;
            order[a] = toPitch;
            order[b] = fromPitch;
            track.drumPads = order;
            this.commit();
            this.buildPads();
            this.flash('交换了鼓垫位置');
        }

        setKeyboardHeight(height) {
            this.state.keysH = Core.clamp(height, 32, 340);
            this.keysBox.style.height = this.state.keysH + 'px';
            if (this.audioBox) this.audioBox.style.height = Math.max(32, this.state.keysH) + 'px';
            this.syncPadsHeight();
            this.resizeViews();
        }

        shiftOctave(delta) {
            this.piano.scrollBy(delta);
        }


        attachPart(host, kind, trackId) {
            const root = Widgets.el('div', {class: 'gmw gmw-part', tabindex: '0'});
            root.style.cssText = this.root.style.cssText;
            host.append(root);
            root.addEventListener('keydown', this.keyHandler);
            const part = {root, kind, trackId};
            this.windowParts.set(host, part);
            if (kind === 'piano') {
                this.pianoRoot = root;
                root.append(this.dockEl);
                this.setDockOpen(true);
                this.closeKeysBtn.hidden = true;
                const resize = () => {
                    root.classList.toggle('compact', root.clientWidth < 640);
                    root.classList.toggle('narrow', root.clientWidth < 560);
                    this.piano.resize();
                };
                if (typeof ResizeObserver !== 'undefined') {
                    part.observer = new ResizeObserver(resize);
                    part.observer.observe(root);
                }
                resize();
            } else if (kind === 'project') {
                this.projectRoot = root;
                root.append(this.projectDrawer, this.toast);
                this.openProjectTab(this.projectTab);
            } else {
                const view = part.view = Object.create(this);
                view.root = root;
                view.pickMenu = view.pickOutside = view.choiceMenu = view.choiceOutside = null;
                view.activeTrack = () => this.state.project.tracks.find(t => t.id === trackId);
                view.state = Object.create(this.state, {masterSelected: {value: trackId === null}});
                for (const method of ['commit', 'liveMix', 'refreshAll', 'rememberFxParam', 'audition', 'flash', 'notifyError']) {
                    view[method] = this[method].bind(this);
                }
                view.touchParam = kind => { this.lastParam = {trackId, kind}; };
                view.renderFx = () => {
                    const y = root.firstChild?.scrollTop || 0;
                    view.closePickList();
                    view.closeChoiceMenu();
                    root.replaceChildren(Panels.buildFx(view));
                    root.firstChild.scrollTop = y;
                };
                view.renderFx();
            }
            return () => {
                this.windowParts.delete(host);
                part.observer?.disconnect();
                if (kind === 'piano') {
                    this.closeCtrlMenu();
                    this.pianoRoot = null;
                    this.root.insertBefore(this.dockEl, this.edgeFxBtn);
                    this.syncDockButtons();
                    this.resizeViews();
                } else if (kind === 'project') {
                    this.closeChoiceMenu();
                    this.projectRoot = null;
                    this.projectDrawer.classList.remove('open');
                    this.root.insertBefore(this.projectDrawer, this.toolsDrawer);
                    this.root.insertBefore(this.toast, this.errorToast);
                    this.projectBtn.classList.remove('on');
                } else {
                    part.view.closePickList();
                    part.view.closeChoiceMenu();
                }
                root.remove();
            };
        }

        refreshParts() {
            this.windowParts.forEach(part => {
                if (!part.view) return;
                const track = part.view.activeTrack();
                if (part.trackId !== null && !track) {
                    this.callbacks.closeFx?.(part.trackId);
                    return;
                }
                const signature = JSON.stringify([this.state.project.master, track?.fx, track?.tone, track?.inst, track?.vol, track?.pan,
                    track?.sends, track?.sendOn, track?.send, this.state.project.tracks.map(t => [t.id,t.name,t.color])]);
                if (part.signature !== signature || part.track !== track || part.master !== this.state.project.master) {
                    part.signature = signature;
                    part.track = track;
                    part.master = this.state.project.master;
                    part.view.renderFx();
                }
            });
        }

        toggleDrawer(name) {
            const open = !this.drawers[name];
            this.closeDrawers();
            if (!open) return;
            this.drawers[name] = true;
            this.openDrawerContent(name);
        }

        openDrawer(name) {
            this.closeDrawers();
            this.drawers[name] = true;
            this.openDrawerContent(name);
        }

        closeDrawers() {
            this.closeCtrlMenu();
            this.closePickList();
            if (this.state.autoEdit) this.closeAutomation();
            Object.keys(this.drawers).forEach(key => { this.drawers[key] = false; });
            this.fxDrawer.classList.remove('open');
            if (!this.projectRoot) this.projectDrawer.classList.remove('open');
            this.toolsDrawer.classList.remove('open');
            this.projectBtn.classList.remove('on');
            this.toolsBtn.classList.remove('on');
        }

        anyDrawerOpen() {
            return ['fx', 'project', 'tools'].some(key => this.drawers[key]);
        }

        watchDrawerOutside() {
            if (this.drawerOutside) return;
            this.drawerOutside = event => {
                if (!this.anyDrawerOpen()) return;
                const target = event.target;
                if (target && target.closest && (target.closest('.gmw-drawer') || target.closest('.gmw-edge-fx') || target.closest('.gmw-menu') || target.closest('.gmw-clip-menu') || target.closest('.gmw-instrument-panel') || target.closest('.gmw-add-clip'))) return;
                this.closeDrawers();
            };
            setTimeout(() => document.addEventListener('pointerdown', this.drawerOutside, true), 0);
        }

        openDrawerContent(name) {
            const el = Widgets.el;
            if (name === 'fx') {
                if (this.callbacks.openPart) {
                    this.drawers.fx = false;
                    const track = this.activeTrack();
                    const owner = this.state.project.tracks.find(t => t.id === track?.channelId) || track;
                    if (this.state.masterSelected || owner) this.callbacks.openPart('fx', this.state.masterSelected ? null : owner.id);
                    return;
                }
                this.fxDrawer.replaceChildren(
                    el('div', {class: 'gmw-drawer-head-bar'}, [el('span', {class: 'gmw-drawer-title', text: 'FX · 混音'})]),
                    Panels.buildFx(this)
                );
                this.fxDrawer.classList.add('open');
            } else if (name === 'project') {
                if (this.callbacks.openPart) {
                    this.drawers.project = false;
                    this.callbacks.openPart('project', null);
                    return;
                }
                this.projectDrawer.replaceChildren(
                    el('div', {class: 'gmw-drawer-head-bar'}, [el('span', {class: 'gmw-drawer-title', text: '项目'})]),
                    Panels.buildProject(this, this.projectTab)
                );
                this.projectDrawer.classList.add('open');
                this.projectBtn.classList.add('on');
            } else {
                this.toolsDrawer.replaceChildren(
                    el('div', {class: 'gmw-drawer-head-bar'}, [el('span', {class: 'gmw-drawer-title', text: '工具'})]),
                    Panels.buildTools(this)
                );
                this.toolsDrawer.classList.add('open');
                this.toolsBtn.classList.add('on');
            }
            this.watchDrawerOutside();
        }

        renderFx() {
            if (this.drawers.fx) this.openDrawerContent('fx');
        }

        toggleStripsByIcon() {
            this.setStripsExpanded(!this.state.stripsExpanded);
        }

        closeAutomation() {
            this.state.autoEdit = null;
            this.state.autoTrackId = null;
            this.updateDockContent();
            this.updatePianoActive();
        }

        rememberFxParam(track, fx, key) {
            if (!track || !fx) return;
            const type = Model.FX_TYPES[fx.type] || Model.FX_TYPES.delay;
            const knobs = type.knobs || [];
            const choices = type.choices || [];
            const knobSpec = knobs.filter(item => item.key === key)[0];
            const choiceSpec = choices.filter(item => item.key === key)[0];
            if (!knobSpec && !choiceSpec) return;
            const def = fx.params && fx.params[key] != null ? fx.params[key] : (knobSpec ? knobSpec.min : 0);
            this.lastFxParam = {
                trackId: track.id, fxId: fx.id, target: 'fx:' + fx.id + ':' + key,
                name: type.name + ' · ' + (knobSpec ? knobSpec.label : (choiceSpec ? (choiceSpec.label || '模式') : key)),
                min: knobSpec ? knobSpec.min : 0, max: knobSpec ? knobSpec.max : 1, def
            };
        }

        openAutomation(trackId, autoId) {
            const track = this.state.project.tracks.filter(t => t.id === trackId)[0];
            if (!track) return;
            const auto = track.automation.filter(item => item.id === autoId)[0];
            if (!auto) return;
            this.closeDrawers();
            this.state.autoTrackId = trackId;
            this.state.autoEdit = auto;
            this.updateDockContent();
            this.updatePianoActive();
            this.buildStrips();
            this.arrange.render();
        }

        openProjectTab(tab) {
            this.projectTab = tab;
            if (this.projectRoot) {
                this.closeChoiceMenu();
                this.projectDrawer.replaceChildren(Panels.buildProject(this, tab));
                this.projectDrawer.classList.add('open');
                return;
            }
            this.openDrawerContent('project');
        }


        activeTrack() {
            const project = this.state.project;
            return project.tracks.filter(t => t.id === this.state.activeTrackId)[0] || project.tracks[0] || null;
        }

        updateTitle() {
            const project = this.state.project;
            this.titleEl.textContent = (project.author ? project.author + ' · ' : '') + (project.title || '未命名工程');
            this.titleEl.title = this.titleEl.textContent;
            this.callbacks.titleChanged?.(project.title);
        }

        refreshTop() {
            this.updateTitle();
        }

        updateCounter() {
            const project = this.state.project;
            const notes = project.tracks.reduce((sum, track) => sum + track.notes.length, 0);
            const measure = Core.formatBeat(this.state.playhead || 0, project.beatsPerBar);
            const track = this.activeTrack();
            const target = this.state.masterSelected ? 'MASTER' : (track ? track.name : '');
            this.counterEl.textContent = measure + ' · 音符 ' + notes + ' · 轨 ' + project.tracks.length +
                (target ? ' · ' + target : '');
        }

        syncTrackSelect() {
            if (!this.trackSelect) return;
            const project = this.state.project;
            this.trackSelect.replaceChildren();
            project.tracks.forEach(track => {
                this.trackSelect.append(Widgets.option(track.id, track.name, track.id === this.state.activeTrackId));
            });
            this.trackSelect.value = this.state.activeTrackId || '';
        }

        updateUndoButtons() {
            this.undoBtn.disabled = !this.history.canUndo();
            this.redoBtn.disabled = !this.history.canRedo();
        }

        refreshAll() {
            this.syncChannels();
            this.refreshParts();
            this.syncBpmValue();
            this.buildStrips();
            this.syncTrackSelect();
            this.updateTitle();
            this.updateCounter();
            this.updateUndoButtons();
            this.state.loop.end = Math.min(this.state.loop.end || Model.totalBeats(this.state.project), Model.totalBeats(this.state.project));
            if (this.state.view === 'arrange') this.arrange.render();
            else if (this.state.view === 'roll') {
                this.roll.render();
                this.roll.renderVelocity();
            }
            if (this.chordRender) this.chordRender();
            if (this.drawers.fx) this.renderFx();
            if (this.state.view === 'mix') this.buildMixer();
            if (this.state.view === 'audioEdit') this.renderAudioClipEditor();
            if (this.state.view === 'volumeEdit') this.renderVolumeEditor();
            this.liveMix();
        }


        addTrack() {
            const track = Model.addTrack(this.state.project, {});
            this.state.activeTrackId = track.id;
            this.commit();
            this.refreshAll();
            this.flash('加了「' + track.name + '」，点 FX 选音色');
        }

        syncChannels() {
            const groups = new Map();
            this.state.project.tracks.forEach(track => {
                const key = track.channelId || track.id;
                if (!groups.has(key)) groups.set(key, []);
                groups.get(key).push(track);
            });
            const keys = ['name', 'color', 'inst', 'vol', 'pan', 'mute', 'solo', 'eq', 'send', 'sendOn', 'fx', 'tone', 'drumSamples'];
            groups.forEach(list => {
                if (list.length < 2) return;
                const primary = list.filter(track => track.id === (track.channelId || track.id))[0] || list[0];
                list.forEach(track => {
                    if (track === primary) return;
                    keys.forEach(key => {
                        track[key] = JSON.parse(JSON.stringify(primary[key] === undefined ? null : primary[key]));
                    });
                });
            });
        }

        commit() {
            this.syncChannels();
            this.history.commit(this.state.project);
            this.refreshParts();
            this.updateUndoButtons();
            this.updateCounter();
            this.autoSave();
            this.checkRouteStatus();
        }

        routeSignature() {
            return Model.routeErrors(this.state.project).join('|');
        }

        checkRouteStatus() {
            const signature = this.routeSignature();
            if (signature === this.lastRouteSignature) return;
            this.lastRouteSignature = signature;
            if (this.state.view === 'arrange') {
                this.buildStrips();
                this.arrange.render();
            }
        }

        undo() {
            const state = this.history.undo();
            if (!state) return;
            this.history.restore(this.state.project, state);
            this.afterHistory();
        }

        redo() {
            const state = this.history.redo();
            if (!state) return;
            this.history.restore(this.state.project, state);
            this.afterHistory();
        }

        afterHistory() {
            if (this.projectRoot) this.openProjectTab(this.projectTab);
            if (!this.state.project.tracks.some(t => t.id === this.state.activeTrackId)) {
                this.state.activeTrackId = (this.state.project.tracks[0] && this.state.project.tracks[0].id) || null;
            }
            this.state.selection = [];
            this.state.clipSel = null;
            this.state.masterSelected = false;
            this.closeAutomation();
            this.refreshAll();
            this.updateUndoButtons();
            this.autoSave();
        }

        liveMix() {
            if (this.engine.ac) this.engine.sync(this.state.project);
        }

        audition(track, pitch) {
            try {
                this.engine.ensure();
                this.engine.sync(this.state.project);
                this.engine.audition(track || this.activeTrack(), pitch, 0.8);
            } catch (error) { }
        }

        toggleRecord() {
            this.state.recording = !this.state.recording;
            this.recBtn.classList.toggle('on', this.state.recording);
            if (this.state.recording) {
                this.state.recordNotes = {};
                this.state.recordedCount = 0;
                if (!this.playing) this.togglePlay();
                this.flash('录音中：按底部钢琴就会录进当前轨道，再点 REC 结束');
            } else {
                const count = this.state.recordedCount || 0;
                if (count) {
                    this.commit();
                    this.flash('录了 ' + count + ' 个音，可以按 Q 量化或撤销重来');
                }
                this.state.recordNotes = {};
                this.state.recordedCount = 0;
            }
        }

        notePressed(pitch) {
            const current = this.activeTrack();
            if (current && (Model.trackType(current) === 'effect' || Model.trackType(current) === 'audio')) return;
            this.auditionPitch(pitch);
            if (!this.state.recording || !this.playing) return;
            const track = this.activeTrack();
            if (!track) return;
            if (!this.state.recordNotes) this.state.recordNotes = {};
            if (this.state.recordNotes[pitch]) return;
            this.state.recordNotes[pitch] = {start: this.state.playhead || 0, track: track.id};
        }

        noteReleased(pitch) {
            const pending = this.state.recordNotes && this.state.recordNotes[pitch];
            if (!pending) return;
            delete this.state.recordNotes[pitch];
            const track = this.state.project.tracks.filter(t => t.id === pending.track)[0] || this.activeTrack();
            if (!track) return;
            const total = Model.totalBeats(this.state.project);
            let dur = (this.state.playhead || 0) - pending.start;
            if (dur < 0) dur += total
            dur = Core.clamp(dur, 0.1, this.state.project.beatsPerBar * 2);
            const grid = this.state.snapOn ? this.state.snap : 0.0625;
            const start = Math.max(0, Math.round(pending.start / grid) * grid);
            Model.addNote(track, pitch, start, dur, 0.8);
            Model.sortNotes(track);
            this.state.recordedCount = (this.state.recordedCount || 0) + 1;
            this.arrange.render();
            this.roll.render();
            this.updateCounter();
        }

        auditionPitch(pitch) {
            const track = this.activeTrack();
            if (!track) return;
            try {
                this.engine.ensure();
                this.engine.sync(this.state.project);
                this.engine.audition(track, pitch, 0.85);
            } catch (error) { }
        }

        touchParam(kind) {
            const track = this.activeTrack();
            if (!track) return;
            this.lastParam = {trackId: track.id, kind};
        }

        currentParam() {
            const track = this.activeTrack();
            if (!track) return null;
            if (this.lastParam && this.lastParam.trackId === track.id) return this.lastParam;
            return {trackId: track.id, kind: 'vol'};
        }

        openCtrlMenu() {
            const el = Widgets.el;
            if (this.ctrlMenu) { this.closeCtrlMenu(); return; }
            const track = this.activeTrack();
            const param = this.currentParam();
            const link = track && (track.ccLinks || []).filter(item => item.param === (param && param.kind))[0];
            const fxReady = this.lastFxParam && track && this.lastFxParam.trackId === track.id;
            const item = (label, handler, disabled) => {
                const button = el('button', {
                    class: 'gmw-menu-item', text: label,
                    onclick: () => {
                        if (disabled) return;
                        this.closeCtrlMenu();
                        handler();
                    }
                });
                if (disabled) button.disabled = true;
                return button;
            };
            const menu = el('div', {class: 'gmw-menu'}, [
                item('链接到 MIDI CC', () => this.startMidiLearn(), !param),
                item('链接到调制轮（CC1）', () => this.bindMidi(param, 1), !param),
                item(link ? '解除链接（CC' + link.cc + '）' : '解除 MIDI 链接', () => this.unlinkMidi(), !link),
                item(fxReady ? '新建自动化轨：' + this.lastFxParam.name : '新建自动化轨', () => this.addAutomationForParam(), !(param || fxReady)),
                item('效果轨音量乐段', () => this.addVolumeAutomation(), !track || Model.trackType(track) !== 'effect'),
                item(this.lastCc ? '链接最近参数（CC' + this.lastCc + '）' : '链接最近参数', () => this.bindMidi(param, this.lastCc || 1), !(param && this.lastCc)),
                el('div', {class: 'gmw-menu-sep'}),
                item('生成器 / 编辑 / 和弦', () => this.openDrawer('tools'))
            ]);
            if (this.callbacks.openPart && !this.pianoRoot) {
                menu.prepend(item('钢琴与播放控制独立窗口', () => this.callbacks.openPart('piano', null)));
            }
            (this.pianoRoot || this.root).append(menu);
            this.ctrlMenu = menu;
            this.ctrlOutside = event => {
                if (menu.contains(event.target) || event.target === this.toolsBtn) return;
                this.closeCtrlMenu();
            };
            setTimeout(() => document.addEventListener('pointerdown', this.ctrlOutside, true), 0);
        }

        closeCtrlMenu() {
            if (this.ctrlMenu) {
                this.ctrlMenu.remove();
                this.ctrlMenu = null;
            }
            if (this.ctrlOutside) {
                document.removeEventListener('pointerdown', this.ctrlOutside, true);
                this.ctrlOutside = null;
            }
        }

        showMenu(anchor, items) {
            const el = Widgets.el;
            this.closeChoiceMenu();
            if (!anchor) return;
            const menu = el('div', {class: 'gmw-clip-menu wide'});
            items.forEach(entry => {
                if (!entry) return;
                if (entry.sep) {
                    menu.append(el('div', {class: 'gmw-menu-sep'}));
                    return;
                }
                const button = el('button', {
                    class: 'gmw-clip-item' + (entry.disabled ? ' disabled' : ''), text: entry.label,
                    onclick: () => {
                        if (entry.disabled) return;
                        this.closeChoiceMenu();
                        entry.action();
                    }
                });
                menu.append(button);
            });
            const menuRoot = this.projectRoot?.contains(anchor) ? this.projectRoot : this.root;
            menuRoot.append(menu);
            const rootRect = menuRoot.getBoundingClientRect();
            const anchorRect = anchor.getBoundingClientRect();
            const width = menu.offsetWidth || 180;
            const height = menu.offsetHeight || 200;
            let left = anchorRect.left - rootRect.left;
            let top = anchorRect.bottom - rootRect.top + 4;
            left = Core.clamp(left, 6, Math.max(6, rootRect.width - width - 6));
            if (top + height > rootRect.height - 6) top = Math.max(6, anchorRect.top - rootRect.top - height - 4);
            menu.style.left = Math.round(left) + 'px';
            menu.style.top = Math.round(top) + 'px';
            this.choiceMenu = menu;
            this.choiceOutside = event => {
                if (menu.contains(event.target) || event.target === anchor) return;
                this.closeChoiceMenu();
            };
            this.armMenu(menu);
            setTimeout(() => document.addEventListener('pointerdown', this.choiceOutside, true), 0);
        }

        closeChoiceMenu() {
            if (this.choiceMenu) {
                this.choiceMenu.remove();
                this.choiceMenu = null;
            }
            if (this.choiceOutside) {
                document.removeEventListener('pointerdown', this.choiceOutside, true);
                this.choiceOutside = null;
            }
        }

        armMenu(menu) {
            if (!menu) return;
            const buttons = Array.from(menu.querySelectorAll('button'));
            buttons.forEach(button => { button.disabled = true; });
            setTimeout(() => buttons.forEach(button => { button.disabled = false; }), 320);
        }

        openPickList(title, entries, onPick) {
            const el = Widgets.el;
            this.closePickList();
            const menu = el('div', {class: 'gmw-menu'}, [el('div', {class: 'gmw-menu-title', text: title})]);
            entries.forEach(entry => {
                menu.append(el('button', {
                    class: 'gmw-menu-item', text: entry.label,
                    onclick: () => {
                        this.closePickList();
                        onPick(entry.id);
                    }
                }));
            });
            this.root.append(menu);
            this.pickMenu = menu;
            this.pickOutside = event => {
                if (menu.contains(event.target)) return;
                this.closePickList();
            };
            setTimeout(() => document.addEventListener('pointerdown', this.pickOutside, true), 0);
        }

        closePickList() {
            if (this.pickMenu) {
                this.pickMenu.remove();
                this.pickMenu = null;
            }
            if (this.pickOutside) {
                document.removeEventListener('pointerdown', this.pickOutside, true);
                this.pickOutside = null;
            }
        }

        startMidiLearn() {
            const param = this.currentParam();
            if (!param) {
                this.flash('先选一条轨道');
                return;
            }
            this.midiLearn = param;
            this.flash('等待 MIDI CC：转一下控制器');
        }

        bindMidi(param, cc) {
            if (!param) return;
            const track = this.state.project.tracks.filter(item => item.id === param.trackId)[0];
            if (!track) return;
            track.ccLinks = (track.ccLinks || []).filter(item => item.param !== param.kind);
            track.ccLinks.push({param: param.kind, cc});
            this.lastCc = cc;
            this.commit();
            this.flash('已把「' + param.kind + '」链到 CC' + cc);
        }

        unlinkMidi() {
            const param = this.currentParam();
            if (!param) return;
            const track = this.state.project.tracks.filter(item => item.id === param.trackId)[0];
            if (!track) return;
            track.ccLinks = (track.ccLinks || []).filter(item => item.param !== param.kind);
            this.commit();
            this.flash('已解除 MIDI 链接');
        }

        addAutomationForParam() {
            const fx = this.lastFxParam;
            if (fx && fx.trackId) {
                const fxTrack = this.state.project.tracks.filter(item => item.id === fx.trackId)[0];
                if (fxTrack) {
                    if (fxTrack.automation.length >= 8) {
                        this.flash('一条轨最多 8 条自动化');
                        return;
                    }
                    const auto = Model.createAutomation(fx.target, {
                        target: fx.target, name: fx.name, min: fx.min, max: fx.max, def: fx.def
                    });
                    fxTrack.automation.push(auto);
                    this.commit();
                    this.refreshAll();
                    this.openAutomation(fxTrack.id, auto.id);
                    return;
                }
            }
            const param = this.currentParam();
            if (!param) return;
            const track = this.state.project.tracks.filter(item => item.id === param.trackId)[0];
            if (!track) return;
            const auto = Model.createAutomation(param.kind);
            track.automation.push(auto);
            this.commit();
            this.openAutomation(track.id, auto.id);
        }

        addVolumeAutomation() {
            const track = this.activeTrack();
            if (!track || Model.trackType(track) !== 'effect') return;
            if (track.automation.length >= 8) {
                this.flash('一条轨最多 8 条自动化');
                return;
            }
            const auto = Model.createAutomation('volume', {
                target: 'volume', name: '音量', min: 0, max: 1.2, def: track.vol
            });
            track.automation.push(auto);
            this.commit();
            this.refreshAll();
            this.openAutomation(track.id, auto.id);
        }

        applyCc(cc, value) {
            const project = this.state.project;
            project.tracks.forEach(track => {
                (track.ccLinks || []).forEach(link => {
                    if (link.cc !== cc) return;
                    if (link.param === 'vol') track.vol = value;
                    else if (link.param === 'pan') track.pan = value * 2 - 1;
                    else if (link.param === 'send') track.send = value;
                });
            });
            this.liveMix();
        }

        openBpmPanel() {
            const el = Widgets.el;
            if (!this.bpmPanel) {
                const overlay = el('div', {class: 'gmw-bpm-overlay', hidden: 'hidden'});
                overlay.addEventListener('pointerdown', event => {
                    if (event.target === overlay) this.closeBpmPanel();
                });
                this.bpmBig = el('input', {
                    class: 'gmw-bpm-input', type: 'number', min: '20', max: '300', step: '1',
                    value: String(Math.round(this.state.project.bpm))
                });
                this.bpmBig.addEventListener('change', () => {
                    const value = Number(this.bpmBig.value);
                    if (Number.isFinite(value)) this.setBpm(value, true);
                    this.bpmBig.value = String(Math.round(this.state.project.bpm));
                });
                this.metroPanelBtn = el('button', {
                    class: 'gmw-bpm-round s-metro', html: '<span class="gmw-ico metronome"></span>',
                    title: '节拍器', onclick: () => this.toggleMetronome()
                });
                this.bpmTapBtn = el('button', {
                    class: 'gmw-bpm-round s-tap', text: 'TAP', title: '点按测速', onclick: () => this.tapTempo()
                });
                const panel = el('div', {class: 'gmw-bpm-editor'}, [
                    this.metroPanelBtn,
                    el('div', {class: 'gmw-bpm-center'}, [
                        this.bpmBig,
                        el('span', {class: 'gmw-bpm-unit', text: 'BPM'})
                    ]),
                    this.bpmTapBtn
                ]);
                overlay.append(
                    panel,
                    el('button', {
                        class: 'gmw-mini gmw-bpm-close', html: '<span class="gmw-ico close"></span>',
                        title: '关闭', onclick: () => this.closeBpmPanel()
                    })
                );
                this.root.append(overlay);
                this.bpmPanel = overlay;
            }
            this.bpmBig.value = String(Math.round(this.state.project.bpm));
            this.bpmPanel.hidden = false;
            this.bpmOutside = event => {
                if (!this.bpmPanel || this.bpmPanel.hidden) return;
                if (this.bpmPanel.contains(event.target)) return;
                this.closeBpmPanel();
            };
            setTimeout(() => document.addEventListener('pointerdown', this.bpmOutside, true), 0);
        }

        closeBpmPanel() {
            if (this.bpmPanel) this.bpmPanel.hidden = true;
            if (this.bpmOutside) {
                document.removeEventListener('pointerdown', this.bpmOutside, true);
                this.bpmOutside = null;
            }
        }

        tapTempo() {
            const now = Date.now();
            this.tapTimes = (this.tapTimes || []).concat([now]).slice(-5);
            if (this.tapTimes.length >= 2) {
                let sum = 0;
                for (let i = 1; i < this.tapTimes.length; i += 1) sum += this.tapTimes[i] - this.tapTimes[i - 1];
                const average = sum / (this.tapTimes.length - 1);
                if (average > 150 && average < 3000) {
                    this.setBpm(60000 / average, false);
                    if (this.bpmTapHint) this.bpmTapHint.textContent = 'TAP';
                } else if (this.bpmTapHint) {
                    this.bpmTapHint.textContent = '再点';
                }
            } else if (this.bpmTapHint) {
                this.bpmTapHint.textContent = '继续点';
            }
        }

        syncMetroButton() {
            if (this.metroPanelBtn) this.metroPanelBtn.classList.toggle('on', this.metronomeOn);
        }

        setBpm(value, commit) {
            const project = this.state.project;
            project.bpm = Core.clamp(Math.round(Number(value) || 120), 20, 300);
            this.syncBpmValue();
            if (this.drawers.project) {
                const shown = this.projectDrawer.querySelector('.gmw-tempo-val b');
                if (shown) shown.textContent = String(project.bpm);
            }
            if (commit !== false) {
                if (this.playing) this.startPlayback(this.state.playhead);
                this.commit();
            }
        }

        syncBpmValue() {
            if (this.bpmBig && document.activeElement !== this.bpmBig) {
                this.bpmBig.value = String(Math.round(this.state.project.bpm));
            }
            const bpm = this.state.project.bpm;
            if (this.bpmValue) this.bpmValue.textContent = String(Math.round(bpm));
            if (this.bpmBig) this.bpmBig.textContent = bpm.toFixed(1);
            if (this.bpmValue) this.bpmValue.textContent = String(Math.round(bpm));
        }

        nudgeBpm(delta) {
            this.setBpm(this.state.project.bpm + delta, true);
        }


        insertChord(chord, sevenths) {
            const track = this.activeTrack();
            if (!track) return;
            const grid = this.state.snap || 0.25;
            const start = Math.round((this.state.playhead || 0) / grid) * grid;
            const pitches = Theory.chordPitches(chord.rootPc, chord.type, 4, {seventh: !!sevenths});
            const dur = this.state.project.beatsPerBar;
            pitches.forEach(pitch => Model.addNote(track, pitch, start, dur * 0.98, 0.62));
            this.commit();
            this.refreshAll();
            this.flash('插入 ' + Theory.chordName(chord.rootPc, chord.type));
        }

        insertProgression() {
            const project = this.state.project;
            const prog = (this.progSelect && this.progSelect.value) || 'pop';
            const {chords} = Model.chordTimeline(project, prog);
            const track = this.activeTrack();
            if (!track) return;
            const start = Math.round((this.state.playhead || 0) / project.beatsPerBar) * project.beatsPerBar;
            const len = project.beatsPerBar;
            let prev = null;
            chords.forEach((chord, index) => {
                const beats = start + index * len;
                if (beats >= Model.totalBeats(project)) return;
                const pitches = Theory.voiceLead(prev, Theory.chordPitches(chord.rootPc, chord.type, 4));
                prev = pitches;
                pitches.forEach(pitch => Model.addNote(track, pitch, beats, len * 0.98, 0.6));
            });
            this.commit();
            this.refreshAll();
            this.flash('插入 ' + chords.length + ' 个和弦');
        }

        snapToKey() {
            const project = this.state.project;
            let changed = 0;
            project.tracks.forEach(track => {
                track.notes.forEach(note => {
                    const nearest = Theory.nearestScalePitch(note.pitch, project.key.root, project.key.mode);
                    if (nearest !== note.pitch) {
                        note.pitch = nearest;
                        changed += 1;
                    }
                });
            });
            this.commit();
            this.refreshAll();
            this.flash('把 ' + changed + ' 个音吸到调内');
        }

        async addAudioClipFromBuffer(name, buffer, bytes, sampleId) {
            const project = this.state.project;
            const track = this.activeTrack();
            if (!track) {
                this.flash('先选一条轨道');
                return null;
            }
            if (Model.trackType(track) !== 'audio') {
                this.flash('音频片段只能放在 Audio Clip Track 上');
                return null;
            }
            this.engine.ensure();
            const id = sampleId || ('smp_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6));
            if (bytes) await Samples.put(id, bytes, name);
            this.engine.buffers.set(id, buffer);
            const beats = Math.max(0.25, Core.timeToBeat(buffer.duration || 1, project.bpm));
            const grid = this.state.snapOn ? (this.state.snap || 0.25) : 0.25;
            const start = Math.max(0, Math.round((this.state.playhead || 0) / grid) * grid);
            const clip = Model.addAudioClip(track, {
                sampleId: id, name: name || '音频', start, dur: beats, offset: 0,
                peaks: Samples.peaksOf(buffer)
            });
            this.commit();
            this.refreshAll();
            this.arrange.render();
            this.flash('加了一段音频：' + clip.name);
            return clip;
        }

        async importAudioFile(file, startBeat) {
            if (!file) return;
            if (!isAudioExtension(file.name)) {
                this.flash('这是错误的音频文件');
                return;
            }
            if (file.size > 80 * 1024 * 1024) {
                this.flash('音频文件过大');
                return;
            }
            try {
                const bytes = await file.arrayBuffer();
                if (!bytes || bytes.byteLength === 0) {
                    this.flash('这是错误的音频文件');
                    return;
                }
                const ac = this.engine.ensure();
                const buffer = await Promise.race([
                    ac.decodeAudioData(bytes.slice(0)),
                    new Promise((resolve, reject) => setTimeout(() => reject(new Error('decode-timeout')), 20000))
                ]);
                if (!buffer || !buffer.length || !buffer.numberOfChannels || (buffer.duration != null && !(buffer.duration > 0))) {
                    this.flash('这是错误的音频文件');
                    return;
                }
                if (startBeat != null) this.seek(startBeat);
                await this.addAudioClipFromBuffer(file.name, buffer, bytes);
            } catch (error) {
                this.flash('这是错误的音频文件');
            }
        }

        async importAudio(startBeat) {
            const file = await pickAudioFile();
            return this.importAudioFile(file, startBeat);
        }

        clipBounds(kind, clip) {
            return {start: clip.start, end: kind === 'audio' ? clip.start + clip.dur : clip.end};
        }

        clipNotes(track, clip) {
            return track.notes.filter(note => note.start >= clip.start - 1e-6 && note.start < clip.end - 1e-6);
        }

        selectTimeRange(start, end) {
            const from = Math.max(0, Math.min(start, end));
            const to = Math.max(from + 0.25, Math.max(start, end));
            this.state.timeSel = {start: from, end: to};
            this.state.loop = {on: true, start: from, end: to};
            this.arrange.render();
            const bpb = this.state.project.beatsPerBar;
            this.flash('选了 ' + ((to - from) / bpb).toFixed((to - from) % bpb === 0 ? 0 : 2) + ' 小节');
        }

        clearTimeSelection() {
            this.state.timeSel = null;
            this.state.loop = {on: false, start: 0, end: Model.totalBeats(this.state.project)};
            this.arrange.render();
        }

        eachTrack(fn) {
            this.state.project.tracks.forEach(fn);
        }

        shiftContent(from, delta) {
            if (!delta) return;
            this.eachTrack(track => {
                track.notes.forEach(note => { if (note.start >= from - 1e-6) note.start = Math.max(0, note.start + delta); });
                (track.audio || []).forEach(clip => { if (clip.start >= from - 1e-6) clip.start = Math.max(0, clip.start + delta); });
                (track.automation || []).forEach(auto => {
                    (auto.points || []).forEach(point => { if (point.beat >= from - 1e-6) point.beat = Math.max(0, point.beat + delta); });
                });
                (track.clipRegions || []).forEach(region => {
                    if (region.start >= from - 1e-6) { region.start = Math.max(0, region.start + delta); region.end = Math.max(region.start + 0.25, region.end + delta); }
                });
                track.clipCuts = (track.clipCuts || []).filter(cut => cut < from - 1e-6 || cut + delta > 0)
                    .map(cut => (cut >= from - 1e-6 ? Math.max(0, cut + delta) : cut));
                Model.sortNotes(track);
            });
            this.state.project.bars = Math.max(1, Math.ceil(Model.totalBeats(this.state.project) / this.state.project.beatsPerBar));
        }

        deleteContent(from, to) {
            const finite = Number.isFinite(to);
            const EPS = 1e-6;
            this.eachTrack(track => {
                const notes = [];
                track.notes.forEach(note => {
                    const s = note.start;
                    const e = note.start + note.dur;
                    if (finite && (e <= from + EPS || s >= to - EPS)) { notes.push(note); return; }
                    if (!finite && e <= from + EPS) { notes.push(note); return; }
                    if (s >= from - EPS && (!finite || e <= to + EPS)) return;
                    if (s < from - EPS && finite && e > to + EPS) {
                        notes.push(Object.assign({}, note, {id: Core.uid('n'), dur: from - s}));
                        notes.push(Object.assign({}, note, {id: Core.uid('n'), start: to, dur: e - to}));
                        return;
                    }
                    if (s < from - EPS) { note.dur = from - s; notes.push(note); return; }
                    note.start = to;
                    note.dur = e - to;
                    notes.push(note);
                });
                track.notes = notes;

                const audio = [];
                (track.audio || []).forEach(clip => {
                    const s = clip.start;
                    const e = clip.start + clip.dur;
                    if (finite && (e <= from + EPS || s >= to - EPS)) { audio.push(clip); return; }
                    if (!finite && e <= from + EPS) { audio.push(clip); return; }
                    if (s >= from - EPS && (!finite || e <= to + EPS)) return;
                    if (s < from - EPS && finite && e > to + EPS) {
                        const right = JSON.parse(JSON.stringify(clip));
                        right.id = Core.uid('a');
                        right.start = to;
                        right.dur = e - to;
                        clip.dur = from - s;
                        audio.push(clip, right);
                        return;
                    }
                    if (s < from - EPS) { clip.dur = from - s; audio.push(clip); return; }
                    clip.start = to;
                    clip.dur = e - to;
                    audio.push(clip);
                });
                track.audio = audio;

                (track.automation || []).forEach(auto => {
                    auto.points = (auto.points || []).filter(point => !(point.beat >= from - EPS && (!finite || point.beat < to - EPS)));
                });
                track.clipRegions = (track.clipRegions || []).filter(region => !(region.start >= from - EPS && (!finite || region.start < to - EPS)));
                track.clipCuts = (track.clipCuts || []).filter(cut => !(cut >= from - EPS && (!finite || cut < to - EPS)));
                Model.sortNotes(track);
            });
        }

        freeTimeSlot(start, length) {
            let target = Math.max(0, start);
            for (let guard = 0; guard < 64; guard += 1) {
                let moved = false;
                this.eachTrack(track => {
                    Arrange.groupClips(track).forEach(segment => {
                        if (segment.start < target + length - 1e-6 && segment.end > target + 1e-6) {
                            target = Math.max(target, segment.end);
                            moved = true;
                        }
                    });
                    (track.audio || []).forEach(segment => {
                        if (segment.start < target + length - 1e-6 && segment.start + segment.dur > target + 1e-6) {
                            target = Math.max(target, segment.start + segment.dur);
                            moved = true;
                        }
                    });
                });
                if (!moved) break;
            }
            return target;
        }

        copyContent(from, to, toBeat) {
            const shift = Math.max(toBeat - from, -from);
            this.eachTrack(track => {
                const source = track.notes.filter(note => note.start >= from - 1e-6 && note.start < to - 1e-6);
                source.forEach(note => {
                    Model.addNote(track, note.pitch, Math.max(0, note.start + shift), note.dur, note.vel);
                });
                Model.sortNotes(track);
                const audio = (track.audio || []).filter(clip => clip.start >= from - 1e-6 && clip.start < to - 1e-6);
                audio.forEach(clip => {
                    const clone = Model.createAudioClip({
                        sampleId: clip.sampleId, name: clip.name, start: Math.max(0, clip.start + shift),
                        dur: clip.dur, offset: clip.offset, peaks: clip.peaks
                    });
                    clone.gain = clip.gain == null ? 1 : clip.gain;
                    track.audio.push(clone);
                });
                (track.automation || []).forEach(auto => {
                    const points = (auto.points || []).filter(point => point.beat >= from - 1e-6 && point.beat < to - 1e-6);
                    points.forEach(point => {
                        auto.points.push({beat: Math.max(0, point.beat + shift), value: point.value});
                    });
                    auto.points.sort((a, b) => a.beat - b.beat);
                });
                if (!Array.isArray(track.clipCuts)) track.clipCuts = [];
                [toBeat, toBeat + (to - from)].forEach(cut => {
                    if (!track.clipCuts.some(value => Math.abs(value - cut) < 1e-6)) track.clipCuts.push(cut);
                });
            });
        }

        openTimeMenu(clientX, clientY) {
            const el = Widgets.el;
            const sel = this.state.timeSel;
            if (!sel) return;
            const from = sel.start;
            const to = sel.end;
            const len = to - from;
            const item = (label, handler) => el('button', {
                class: 'gmw-clip-item', text: label,
                onclick: () => {
                    this.closeTimeMenu();
                    handler();
                }
            });
            const menu = el('div', {class: 'gmw-clip-menu'}, [
                item('插入空白', () => {
                    this.shiftContent(from, len);
                    this.state.project.bars = Core.clamp(this.state.project.bars + Math.ceil(len / this.state.project.beatsPerBar), 1, 512);
                    this.commit();
                    this.refreshAll();
                }),
                item('删除空白', () => {
                    this.deleteContent(from, to);
                    this.shiftContent(to, -len);
                    this.commit();
                    this.refreshAll();
                }),
                item('裁切到选区', () => {
                    this.deleteContent(0, from);
                    this.shiftContent(from, -from);
                    this.deleteContent(len, Infinity);
                    this.clearTimeSelection();
                    this.commit();
                    this.refreshAll();
                }),
                item('复制', () => {
                    this.state.clipboardTime = {start: from, end: to};
                    this.flash('已复制时间条，长按时间条可粘贴');
                }),
                item('移到播放线', () => {
                    this.copyContent(from, to, this.state.playhead || 0);
                    this.deleteContent(from, to);
                    this.commit();
                    this.refreshAll();
                }),
                item('复制到播放线', () => {
                    this.copyContent(from, to, this.state.playhead || 0);
                    this.commit();
                    this.refreshAll();
                }),
                item('删除', () => {
                    this.deleteContent(from, to);
                    this.commit();
                    this.refreshAll();
                }),
                item('取消选择', () => this.clearTimeSelection())
            ]);
            this.root.append(menu);
            this.closeTimeMenu = () => {
                menu.remove();
                if (this.timeOutside) {
                    document.removeEventListener('pointerdown', this.timeOutside, true);
                    this.timeOutside = null;
                }
            };
            const rect = this.root.getBoundingClientRect();
            const width = menu.offsetWidth || 150;
            const height = menu.offsetHeight || 320;
            menu.style.left = Core.clamp(clientX - rect.left, 6, Math.max(6, rect.width - width - 6)) + 'px';
            menu.style.top = Core.clamp(clientY - rect.top, 6, Math.max(6, rect.height - height - 6)) + 'px';
            this.timeMenu = menu;
            this.timeOutside = event => {
                if (menu.contains(event.target)) return;
                this.closeTimeMenu();
            };
            setTimeout(() => document.addEventListener('pointerdown', this.timeOutside, true), 0);
        }

        snapshotClip(track, clip, kind) {
            const bounds = this.clipBounds(kind, clip);
            if (kind === 'audio') {
                return {kind, start: bounds.start, end: bounds.end, audio: JSON.parse(JSON.stringify(clip))};
            }
            if (clip.region) {
                return {kind, start: bounds.start, end: bounds.end, region: true};
            }
            return {
                kind, start: bounds.start, end: bounds.end,
                notes: this.clipNotes(track, clip).map(note => ({pitch: note.pitch, start: note.start, dur: note.dur, vel: note.vel}))
            };
        }

        pasteClipAt(trackId, beat) {
            const data = this.state.clipboardClip;
            const track = this.state.project.tracks.filter(item => item.id === trackId)[0];
            if (!data || !track) return false;
            const length = data.end - data.start;
            if (data.kind === 'automation' && data.points) {
                const target = data.target || 'vol';
                const trackType = Model.trackType(track);
                if (target === 'volume' && trackType !== 'effect') {
                    this.flash('效果轨音量乐段只能粘贴到效果轨');
                    return false;
                }
                const fxMatch = /^fx:([^:]+):/.exec(target);
                if (fxMatch && !(track.fx || []).some(fx => fx.id === fxMatch[1])) {
                    this.flash('目标轨没有对应的效果模块');
                    return false;
                }
                let auto = (track.automation || []).filter(item => item.target === target)[0];
                if (!auto) {
                    if (!Array.isArray(track.automation)) track.automation = [];
                    auto = Model.createAutomation(target, {
                        target,
                        name: data.autoName,
                        min: data.autoMin,
                        max: data.autoMax,
                        def: data.autoDef
                    });
                    track.automation.push(auto);
                }
                if (!Array.isArray(auto.clips)) auto.clips = [];
                const proxy = {notes: [], clipRegions: auto.clips.map(item => ({id: item.id, start: item.start, end: item.end}))};
                const targetStart = this.arrange.freeStart(proxy, Math.max(0, beat), length, null);
                const shift = targetStart - data.start;
                const id = Core.uid('aclip');
                auto.clips.push({id, start: targetStart, end: targetStart + length});
                data.points.forEach(point => {
                    Model.addAutomationPoint(auto, point.beat + shift, point.value, point.curve);
                });
                this.state.activeTrackId = track.id;
                this.state.clipSel = {trackId: track.id, start: targetStart, end: targetStart + length, kind: target === 'volume' ? 'volume' : 'automation', clipId: id, autoId: auto.id};
                this.commit();
                this.refreshAll();
                this.flash('粘贴好了');
                return true;
            }
            const target = this.arrange.freeStart(track, Math.max(0, beat), length, null);
            const shift = target - data.start;
            if (data.kind === 'audio' && data.audio) {
                const clone = JSON.parse(JSON.stringify(data.audio));
                clone.id = Core.uid('a');
                clone.start = Math.max(0, data.start + shift);
                if (!Array.isArray(track.audio)) track.audio = [];
                track.audio.push(clone);
            } else if (data.region) {
                if (!Array.isArray(track.clipRegions)) track.clipRegions = [];
                track.clipRegions.push({id: Core.uid('r'), start: Math.max(0, data.start + shift), end: Math.max(0, data.end + shift)});
            } else if (data.notes) {
                const clipId = Core.uid('clip');
                data.notes.forEach(note => {
                    const created = Model.addNote(track, note.pitch, Math.max(0, note.start + shift), note.dur, note.vel);
                    created.clipId = clipId;
                });
                Model.sortNotes(track);
                if (!Array.isArray(track.clipCuts)) track.clipCuts = [];
                [Math.max(0, data.start + shift), Math.max(0, data.end + shift)].forEach(cut => {
                    if (!track.clipCuts.some(value => Math.abs(value - cut) < 1e-6)) track.clipCuts.push(cut);
                });
            }
            this.state.activeTrackId = track.id;
            this.state.clipSel = {trackId: track.id, start: Math.max(0, data.start + shift), end: Math.max(0, data.end + shift), kind: 'notes'};
            this.commit();
            this.refreshAll();
            this.flash('粘贴好了');
            return true;
        }

        ensureClipId(track, clip) {
            if (clip && clip.id) return clip.id;
            const id = Core.uid('clip');
            this.clipNotes(track, clip).forEach(note => { note.clipId = id; });
            if (clip) clip.id = id;
            return id;
        }

        openTimeLongPress(beat, had, clientX, clientY) {
            const el = Widgets.el;
            const bpb = this.state.project.beatsPerBar;
            const barStart = Math.max(0, Math.floor(beat / bpb) * bpb);
            const menu = el('div', {class: 'gmw-clip-menu'});
            const add = (label, handler, disabled) => menu.append(el('button', {
                class: 'gmw-clip-item' + (disabled ? ' disabled' : ''),
                text: label,
                onclick: () => {
                    if (disabled) return;
                    menu.remove();
                    handler();
                }
            }));
            add('粘贴时间条', () => {
                this.copyContent(this.state.clipboardTime.start, this.state.clipboardTime.end, barStart);
                this.commit();
                this.refreshAll();
                this.flash('粘贴了时间条');
            }, !this.state.clipboardTime);
            add('取消选择', () => {
                this.clearTimeSelection();
            }, !this.state.timeSel && !had);
            add('选择当前小节', () => {
                this.selectTimeRange(barStart, barStart + bpb);
            });
            this.root.append(menu);
            this.armMenu(menu);
            const rect = this.root.getBoundingClientRect();
            menu.style.left = Core.clamp(clientX - rect.left, 6, Math.max(6, rect.width - 170)) + 'px';
            menu.style.top = Core.clamp(clientY - rect.top, 6, Math.max(6, rect.height - 160)) + 'px';
            setTimeout(() => {
                const close = event => {
                    if (!menu.contains(event.target)) { menu.remove(); document.removeEventListener('pointerdown', close, true); }
                };
                document.addEventListener('pointerdown', close, true);
            }, 0);
        }

        openEmptyLongPress(trackId, beat, clientX, clientY) {
            if (!trackId || !this.state.clipboardClip) return;
            const el = Widgets.el;
            this.closePickList();
            const menu = el('div', {class: 'gmw-clip-menu'}, [
                el('button', {
                    class: 'gmw-clip-item', text: '粘贴',
                    onclick: () => { menu.remove(); this.pasteClipAt(trackId, beat); }
                })
            ]);
            this.root.append(menu);
            const rect = this.root.getBoundingClientRect();
            menu.style.left = Core.clamp(clientX - rect.left, 6, rect.width - 100) + 'px';
            menu.style.top = Core.clamp(clientY - rect.top, 6, rect.height - 60) + 'px';
            this.pasteMenu = menu;
            setTimeout(() => {
                const close = event => {
                    if (!menu.contains(event.target)) { menu.remove(); document.removeEventListener('pointerdown', close, true); }
                };
                document.addEventListener('pointerdown', close, true);
            }, 0);
        }

        openMultiMenu(entries, clientX, clientY) {
            const el = Widgets.el;
            if (!entries || !entries.length) return;
            const menu = el('div', {class: 'gmw-clip-menu'});
            const apply = fn => {
                menu.remove();
                entries.forEach(item => fn(item.track, item.clip, item.kind));
                this.commit();
                this.refreshAll();
            };
            menu.append(
                el('button', {class: 'gmw-clip-item', text: '复制', onclick: () => {
                    menu.remove();
                    if (entries[0]) this.state.clipboardClip = this.snapshotClip(entries[0].track, entries[0].clip, entries[0].kind);
                    this.flash('已复制，长按空白处可粘贴');
                }}),
                el('button', {class: 'gmw-clip-item', text: '吸附', onclick: () => apply((track, clip, kind) => this.snapClip(track, clip, kind))}),
                el('button', {class: 'gmw-clip-item', text: '删除', onclick: () => apply((track, clip, kind) => this.deleteClip(track, clip, kind))}),
                el('button', {class: 'gmw-clip-item disabled', text: '编辑'}),
                el('button', {class: 'gmw-clip-item', text: '更多…', onclick: () => {
                    menu.replaceChildren(
                        el('button', {class: 'gmw-clip-item disabled', text: '切片'}),
                        el('button', {class: 'gmw-clip-item disabled', text: '取消循环'}),
                        el('button', {class: 'gmw-clip-item disabled', text: '合并'}),
                        el('button', {class: 'gmw-clip-item', text: '静音', onclick: () => apply(track => { track.mute = true; })}),
                        el('button', {class: 'gmw-clip-item', text: '取消静音', onclick: () => apply(track => { track.mute = false; })})
                    );
                }})
            );
            this.root.append(menu);
            this.armMenu(menu);
            const rect = this.root.getBoundingClientRect();
            menu.style.left = Core.clamp(clientX - rect.left, 6, Math.max(6, rect.width - 140)) + 'px';
            menu.style.top = Core.clamp(clientY - rect.top, 6, Math.max(6, rect.height - 190)) + 'px';
            setTimeout(() => {
                const close = event => {
                    if (!menu.contains(event.target)) { menu.remove(); document.removeEventListener('pointerdown', close, true); }
                };
                document.addEventListener('pointerdown', close, true);
            }, 0);
        }

        openTimePasteMenu(beat, clientX, clientY) {
            const data = this.state.clipboardTime;
            if (!data) return;
            const el = Widgets.el;
            const menu = el('div', {class: 'gmw-clip-menu'}, [
                el('button', {
                    class: 'gmw-clip-item', text: '粘贴时间条',
                    onclick: () => {
                        menu.remove();
                        const target = this.freeTimeSlot(Math.max(0, beat), data.end - data.start);
                        this.copyContent(data.start, data.end, target);
                        this.commit();
                        this.refreshAll();
                        this.flash('粘贴了时间条');
                    }
                })
            ]);
            this.root.append(menu);
            this.armMenu(menu);
            const rect = this.root.getBoundingClientRect();
            menu.style.left = Core.clamp(clientX - rect.left, 6, Math.max(6, rect.width - 140)) + 'px';
            menu.style.top = Core.clamp(clientY - rect.top, 6, Math.max(6, rect.height - 70)) + 'px';
            setTimeout(() => {
                const close = event => {
                    if (!menu.contains(event.target)) { menu.remove(); document.removeEventListener('pointerdown', close, true); }
                };
                document.addEventListener('pointerdown', close, true);
            }, 0);
        }

        similarChannelColor() {
            const tracks = this.state.project.tracks;
            const palette = Model.COLORS;
            const hue = hex => {
                const value = String(hex || '').replace('#', '');
                if (value.length !== 6) return 0;
                const r = parseInt(value.slice(0, 2), 16) / 255;
                const g = parseInt(value.slice(2, 4), 16) / 255;
                const b = parseInt(value.slice(4, 6), 16) / 255;
                const max = Math.max(r, g, b);
                const min = Math.min(r, g, b);
                if (max === min) return 0;
                const d = max - min;
                let h = 0;
                if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
                else if (max === g) h = ((b - r) / d + 2) * 60;
                else h = ((r - g) / d + 4) * 60;
                return h;
            };
            if (!tracks.length) return palette[0];
            const last = tracks[tracks.length - 1].color;
            const base = hue(last);
            let best = palette.filter(color => color !== last)[0] || palette[0];
            let bestDiff = Infinity;
            palette.forEach(color => {
                let diff = Math.abs(hue(color) - base);
                diff = Math.min(diff, 360 - diff);
                if (color !== last && diff > 4 && diff < bestDiff) {
                    bestDiff = diff;
                    best = color;
                }
            });
            return best;
        }

        openInstrumentPicker(mode) {
            const el = Widgets.el;
            this.closePickList();
            const panel = el('div', {class: 'gmw-instrument-panel'});
            const list = el('div', {class: 'gmw-instrument-list'});
            const cats = el('div', {class: 'gmw-instrument-cats'});

            const choose = id => {
                panel.remove();
                if (mode.type === 'insert' && mode.trackId) this.changeInstrument(mode.trackId, id);
                else this.createChannel(id);
            };

            const special = type => {
                panel.remove();
                const names = {audio: 'Audio Clip Track', aux: 'FX Track'};
                const track = Model.addTrack(this.state.project, {
                    name: names[type] + ' ' + (this.state.project.tracks.length + 1),
                    color: this.similarChannelColor(), type: type === 'audio' ? 'audio' : 'effect'
                });
                this.state.activeTrackId = track.id;
                this.state.masterSelected = false;
                this.commit();
                this.refreshAll();
                if (type === 'audio') {
                    this.setDockOpen(true);
                    this.state.keysOn = true;
                    this.updateDockContent();
                }
                this.flash('新建' + (type === 'audio' ? '音频片段轨' : '效果轨'));
            };

            const fill = type => {
                list.replaceChildren();
                if (type === 'audio' || type === 'aux') {
                    list.append(el('button', {
                        class: 'gmw-instrument-item',
                        text: type === 'audio' ? '＋ 新建 Audio Clip Track' : '＋ 新建 Effect Track（AUX）',
                        onclick: () => special(type)
                    }));
                    return;
                }
                if (type === 'drums') {
                    ['808kit', '909kit', 'studio', 'live'].forEach(id => {
                        list.append(el('button', {class: 'gmw-instrument-item', text: Engine.instOf(id).name, onclick: () => choose(id)}));
                    });
                } else {
                    Object.keys(Engine.INSTRUMENTS).filter(id => Engine.INSTRUMENTS[id].kind !== 'kit').forEach(id => {
                        const inst = Engine.instOf(id);
                        list.append(el('button', {class: 'gmw-instrument-item', text: inst.name + ' · ' + inst.group, onclick: () => choose(id)}));
                    });
                }
            };

            const categories = [
                {id: 'synth', label: '乐器'},
                {id: 'drums', label: '鼓组'},
                {id: 'audio', label: '音频片段'},
                {id: 'aux', label: '效果轨道（AUX）'},
                {id: 'record', label: '音频录制', disabled: true},
                {id: 'rack', label: '机架', disabled: true}
            ];
            categories.forEach(category => {
                cats.append(el('button', {
                    class: 'gmw-instrument-cat' + (category.id === 'drums' ? ' on' : '') + (category.disabled ? ' disabled' : ''),
                    text: category.label,
                    onclick: event => {
                        if (category.disabled) { this.flash('暂不支持这个通道类型'); return; }
                        Array.from(cats.children).forEach(item => item.classList.remove('on'));
                        event.currentTarget.classList.add('on');
                        fill(category.id);
                    }
                }));
            });

            panel.append(
                el('div', {class: 'gmw-instrument-head'}, [
                    el('b', {text: '通道'}),
                    el('span', {class: 'gmw-grow'}),
                    el('button', {class: 'gmw-mini', html: '<span class="gmw-ico close"></span>', title: '关闭', onclick: () => panel.remove()})
                ]),
                el('div', {class: 'gmw-instrument-body'}, [cats, list])
            );
            this.root.append(panel);
            fill('drums');
        }

        changeInstrument(trackId, instId) {
            this.closePickList();
            const track = this.state.project.tracks.filter(item => item.id === trackId)[0];
            if (!track) return;
            track.inst = instId;
            this.commit();
            this.refreshAll();
            this.audition(track, 60);
            this.flash('乐器换成了「' + Engine.instOf(instId).name + '」');
        }

        deleteChannel(track) {
            const channelId = track.channelId || track.id;
            this.state.project.tracks = this.state.project.tracks.filter(item => (item.channelId || item.id) !== channelId);
            this.state.activeTrackId = (this.state.project.tracks[0] || {}).id || null;
            this.commit();
            this.refreshAll();
        }

        createChannel(instId) {
            this.closePickList();
            const inst = Engine.instOf(instId);
            const track = Model.addTrack(this.state.project, {inst: instId, name: inst.name, color: this.similarChannelColor()});
            this.state.activeTrackId = track.id;
            this.state.masterSelected = false;
            this.commit();
            this.refreshAll();
            this.flash('新建通道：' + inst.name);
        }

        openChannelMenu(track, clientX, clientY) {
            const el = Widgets.el;
            const menu = el('div', {class: 'gmw-clip-menu'});
            const add = (label, handler, disabled) => menu.append(el('button', {
                class: 'gmw-clip-item' + (disabled ? ' disabled' : ''), text: label,
                onclick: () => {
                    if (disabled) return;
                    menu.remove();
                    handler();
                }
            }));
            const channel = this.primaryChannel(track);
            const noInstrument = Model.trackType(channel) === 'effect' || Model.trackType(channel) === 'audio';
            const audioChannel = Model.trackType(channel) === 'audio';
            add('通道设置', () => this.openChannelSettings(channel));
            add('插入通道（换乐器）', () => this.openInstrumentPicker({type: 'insert', trackId: channel.id}), noInstrument);
            add('克隆通道', () => this.cloneChannel(channel));
            add('添加轨道（同通道）', () => this.addTrackToChannel(channel), Model.trackType(channel) === 'effect');
            add('另存为 MIDI', () => this.call('exportMidiTrack', channel.id), audioChannel);
            add('导入 MIDI 轨道', () => this.call('importMidiTracks'), audioChannel);
            add('删除通道', () => this.deleteChannel(channel));
            this.root.append(menu);
            this.armMenu(menu);
            const rect = this.root.getBoundingClientRect();
            menu.style.left = Core.clamp(clientX - rect.left, 6, Math.max(6, rect.width - 190)) + 'px';
            menu.style.top = Core.clamp(clientY - rect.top, 6, Math.max(6, rect.height - 240)) + 'px';
            this.channelMenu = menu;
            this.channelOutside = event => {
                if (menu.contains(event.target)) return;
                menu.remove();
                document.removeEventListener('pointerdown', this.channelOutside, true);
                this.channelOutside = null;
            };
            setTimeout(() => document.addEventListener('pointerdown', this.channelOutside, true), 0);
        }

        openTrackMenu(track, clientX, clientY) {
            const el = Widgets.el;
            const menu = el('div', {class: 'gmw-clip-menu'});
            const add = (label, handler, disabled) => menu.append(el('button', {
                class: 'gmw-clip-item' + (disabled ? ' disabled' : ''), text: label,
                onclick: () => {
                    if (disabled) return;
                    menu.remove();
                    handler();
                }
            }));
            const channel = this.primaryChannel(track);
            const noInstrument2 = Model.trackType(channel) === 'effect' || Model.trackType(channel) === 'audio';
            const audioChannel2 = Model.trackType(channel) === 'audio';
            add('通道设置', () => this.openChannelSettings(channel));
            add('插入通道（换乐器）', () => this.openInstrumentPicker({type: 'insert', trackId: channel.id}), noInstrument2);
            add('克隆通道', () => this.cloneChannel(channel));
            add('添加轨道', () => this.addTrackToChannel(channel), Model.trackType(channel) === 'effect');
            add('删除轨道', () => this.deleteTrack(track));
            add('隐藏轨道', () => {}, true);
            add('另存为 MIDI', () => this.call('exportMidiTrack', channel.id), audioChannel2);
            add('导入 MIDI 轨道', () => this.call('importMidiTracks'), audioChannel2);
            add('删除通道', () => this.deleteChannel(channel));
            this.root.append(menu);
            this.armMenu(menu);
            const rect = this.root.getBoundingClientRect();
            menu.style.left = Core.clamp(clientX - rect.left, 6, Math.max(6, rect.width - 190)) + 'px';
            menu.style.top = Core.clamp(clientY - rect.top, 6, Math.max(6, rect.height - 300)) + 'px';
            this.channelMenu = menu;
            this.channelOutside = event => {
                if (menu.contains(event.target)) return;
                menu.remove();
                document.removeEventListener('pointerdown', this.channelOutside, true);
                this.channelOutside = null;
            };
            setTimeout(() => document.addEventListener('pointerdown', this.channelOutside, true), 0);
        }

        deleteTrack(track) {
            this.state.project.tracks = this.state.project.tracks.filter(item => item.id !== track.id);
            if (this.state.activeTrackId === track.id) {
                this.state.activeTrackId = (this.state.project.tracks[0] || {}).id || null;
            }
            this.commit();
            this.refreshAll();
            this.flash('删除了轨道');
        }

        primaryChannel(track) {
            const key = track.channelId || track.id;
            return this.state.project.tracks.filter(item => (item.channelId || item.id) === key && item.id === key)[0] || track;
        }

        addTrackToChannel(channel) {
            const type = Model.trackType(channel);
            const sibling = Model.createTrack({
                name: channel.name, inst: channel.inst, color: channel.color,
                type: type === 'audio' ? 'audio' : undefined,
                channelId: channel.channelId || channel.id
            });
            const index = this.state.project.tracks.indexOf(channel);
            this.state.project.tracks.splice(index + 1, 0, sibling);
            this.state.activeTrackId = sibling.id;
            this.commit();
            this.refreshAll();
            this.flash('为这个通道添加了一条轨道');
        }

        cloneChannel(track) {
            const clone = JSON.parse(JSON.stringify(track));
            clone.id = Core.uid('trk');
            clone.channelId = clone.id;
            clone.name = track.name + ' 副本';
            clone.notes.forEach(note => { note.id = Core.uid('n'); });
            const index = this.state.project.tracks.indexOf(track);
            this.state.project.tracks.splice(index + 1, 0, clone);
            this.state.activeTrackId = clone.id;
            this.commit();
            this.refreshAll();
            this.flash('克隆了通道');
        }

        openChannelSettings(track) {
            const el = Widgets.el;
            const panel = el('div', {class: 'gmw-channel-settings'});
            const input = el('input', {class: 'gmw-text', value: track.name, maxlength: '24'});
            const colors = el('div', {class: 'gmw-swatches'});
            let picked = track.color;
            const selectColor = (color, source) => {
                picked = color;
                Array.from(colors.children).forEach(item => item.classList.remove('on'));
                if (source) source.classList.add('on');
                custom.value = /^#[0-9a-f]{6}$/i.test(color) ? color : custom.value;
            };
            Model.COLORS.forEach(color => {
                const swatch = el('button', {class: 'gmw-swatch' + (color === picked ? ' on' : ''), style: 'background:' + color, title: color});
                swatch.addEventListener('click', () => selectColor(color, swatch));
                colors.append(swatch);
            });
            const custom = el('input', {type: 'color', class: 'gmw-color-input', value: /^#[0-9a-f]{6}$/i.test(picked) ? picked : '#4ea1ff'});
            custom.addEventListener('input', () => selectColor(custom.value, null));
            panel.append(
                el('div', {class: 'gmw-drawer-sub', text: '通道设置'}),
                el('div', {class: 'gmw-field'}, [el('label', {text: '名字'}), input]),
                el('div', {class: 'gmw-field'}, [el('label', {text: '调色板'}), colors, custom]),
                el('div', {class: 'gmw-grid2'}, [
                    el('button', {
                        class: 'primary', text: '保存',
                        onclick: () => {
                            track.name = input.value.trim().slice(0, 24) || track.name;
                            track.color = picked;
                            panel.remove();
                            this.commit();
                            this.refreshAll();
                        }
                    }),
                    el('button', {text: '取消', onclick: () => panel.remove()})
                ])
            );
            this.root.append(panel);
        }

        closeAddClip() {
            if (this.addClipBtn) {
                this.addClipBtn.remove();
                this.addClipBtn = null;
            }
            if (this.addClipOutside) {
                document.removeEventListener('pointerdown', this.addClipOutside, true);
                this.addClipOutside = null;
            }
            if (this.addClipUp) {
                document.removeEventListener('pointerup', this.addClipUp, true);
                this.addClipUp = null;
            }
        }

        showAddClip(trackId, beat, clientX, clientY) {
            const el = Widgets.el;
            this.closeAddClip();
            const track = this.state.project.tracks.filter(item => item.id === trackId)[0];
            const rect = this.root.getBoundingClientRect();
            const button = el('button', {class: 'gmw-add-clip', text: '+Clip'});
            button.style.left = Core.clamp(clientX - rect.left - 26, 4, Math.max(4, rect.width - 60)) + 'px';
            button.style.top = Core.clamp(clientY - rect.top - 18, 4, Math.max(4, rect.height - 40)) + 'px';
            button.addEventListener('click', () => {
                if (track && Model.trackType(track) === 'audio') {
                    this.openAudioClipPicker(track, beat, button);
                    this.closeAddClip();
                } else {
                    this.closeAddClip();
                    this.createClip(trackId, beat);
                }
            });
            button.disabled = true;
            setTimeout(() => { button.disabled = false; }, 340);
            this.root.append(button);
            this.addClipBtn = button;
            this.addClipOutside = event => {
                if (button.contains(event.target)) return;
                this.closeAddClip();
            };
            setTimeout(() => document.addEventListener('pointerdown', this.addClipOutside, true), 0);
        }

        availableClipLength(auto, start, wanted, exclude) {
            if ((auto.clips || []).some(clip => clip !== exclude && start >= clip.start - 1e-6 && start < clip.end - 1e-6)) return 0;
            const next = (auto.clips || []).filter(clip => clip !== exclude && clip.start > start + 1e-6).sort((a, b) => a.start - b.start)[0];
            return Math.max(0, Math.min(wanted, next ? next.start - start : wanted));
        }

        addAutomationClipAt(auto, beat) {
            if (!Array.isArray(auto.clips)) auto.clips = [];
            const bpb = this.state.project.beatsPerBar || 4;
            const start = Math.max(0, Math.round((Number(beat) || 0) * 4) / 4);
            const length = this.availableClipLength(auto, start, bpb);
            if (length < 0.25) {
                this.flash('当前位置没有足够空间添加自动化 clip');
                return;
            }
            auto.clips.push({id: Core.uid('aclip'), start, end: start + length});
            this.commit();
            this.buildStrips();
            this.arrange.render();
            this.flash('已添加自动化 clip');
        }

        showAddAutomationClip(track, auto, beat, clientX, clientY) {
            const el = Widgets.el;
            this.closeAddClip();
            const rect = this.root.getBoundingClientRect();
            const button = el('button', {class: 'gmw-add-clip', text: '+Clip'});
            button.style.left = Core.clamp(clientX - rect.left - 26, 4, Math.max(4, rect.width - 60)) + 'px';
            button.style.top = Core.clamp(clientY - rect.top - 18, 4, Math.max(4, rect.height - 40)) + 'px';
            let done = false;
            const add = () => {
                if (done) return;
                done = true;
                this.closeAddClip();
                this.addAutomationClipAt(auto, beat);
            };
            button.addEventListener('click', event => {
                event.preventDefault();
                event.stopPropagation();
                add();
            });
            button.disabled = true;
            setTimeout(() => { button.disabled = false; }, 340);
            this.root.append(button);
            this.addClipBtn = button;
            this.addClipOutside = event => {
                if (button.contains(event.target)) return;
                this.closeAddClip();
            };
            setTimeout(() => document.addEventListener('pointerdown', this.addClipOutside, true), 0);
        }

        openVolumeClipMenu(track, auto, clip, clientX, clientY) {
            const el = Widgets.el;
            this.closeClipMenu();
            this.state.clipSel = {trackId: track.id, start: clip.start, end: clip.end, kind: 'volume', clipId: clip.id, autoId: auto.id};
            this.arrange.render();
            const item = (label, handler, disabled) => el('button', {
                class: 'gmw-clip-item' + (disabled ? ' disabled' : ''),
                text: label,
                onclick: () => {
                    if (disabled) return;
                    this.closeClipMenu();
                    handler();
                }
            });
            const menu = el('div', {class: 'gmw-clip-menu'}, [
                item('编辑', () => this.openVolumeEditor(track, auto, clip)),
                item('复制', () => this.copyVolumeClip(track, auto, clip)),
                item('吸附', () => this.snapVolumeClip(auto, clip)),
                item('删除', () => this.deleteVolumeClip(track, auto, clip)),
                item('更多…', () => this.openVolumeMoreMenu(track, auto, clip, clientX, clientY))
            ]);
            this.root.append(menu);
            this.placeMenu(menu, clientX, clientY, 150, 190);
            this.clipMenu = menu;
            this.clipOutside = event => {
                if (menu.contains(event.target)) return;
                this.closeClipMenu();
            };
            setTimeout(() => document.addEventListener('pointerdown', this.clipOutside, true), 0);
        }

        nextVolumeClip(auto, clip) {
            return (auto.clips || []).filter(item => item.start > clip.start + 1e-6).sort((a, b) => a.start - b.start)[0] || null;
        }

        combineVolumeClip(auto, clip) {
            const next = this.nextVolumeClip(auto, clip);
            if (!next) {
                this.flash('后面没有可以合并的音量乐段');
                return;
            }
            const duration = next.end - next.start;
            next.start = clip.end;
            next.end = next.start + duration;
            this.commit();
            this.buildStrips();
            this.arrange.render();
            this.flash('和下一段音量乐段合并');
        }

        openVolumeMoreMenu(track, auto, clip, clientX, clientY) {
            const el = Widgets.el;
            const menu = el('div', {class: 'gmw-clip-menu'});
            const item = (label, handler, disabled) => el('button', {
                class: 'gmw-clip-item' + (disabled ? ' disabled' : ''),
                text: label,
                onclick: () => {
                    if (disabled) return;
                    this.closeClipMenu();
                    handler();
                }
            });
            const playhead = this.state.playhead || 0;
            const inside = playhead > clip.start - 1e-6 && playhead < clip.end - 1e-6;
            menu.append(
                item('切片', () => this.splitVolumeClip(auto, clip, playhead), !inside),
                item('合并', () => this.combineVolumeClip(auto, clip), !this.nextVolumeClip(auto, clip)),
                item('静音', () => {
                    track.mute = true;
                    this.engine.sync(this.state.project);
                    this.commit();
                    this.refreshAll();
                }),
                item('取消静音', () => {
                    track.mute = false;
                    this.engine.sync(this.state.project);
                    this.commit();
                    this.refreshAll();
                }),
                item('取消循环', () => {}, true),
                item('返回', () => this.openVolumeClipMenu(track, auto, clip, clientX, clientY))
            );
            this.root.append(menu);
            this.placeMenu(menu, clientX, clientY, 150, 190);
            this.clipMenu = menu;
            this.clipOutside = event => {
                if (menu.contains(event.target)) return;
                this.closeClipMenu();
            };
            setTimeout(() => document.addEventListener('pointerdown', this.clipOutside, true), 0);
        }

        copyVolumeClip(track, auto, clip) {
            const spec = Model.automationSpec(auto);
            const duration = Math.max(0, clip.end - clip.start);
            const sourcePoints = (auto.points || []).slice().sort((a, b) => a.beat - b.beat);
            const points = [];
            if (sourcePoints.length && duration > 0) {
                // Keep exact clip boundaries and sample the original curve at a
                // spacing larger than addAutomationPoint's 1/32-beat merge tolerance.
                const step = Math.max(1 / 16, duration / 1024);
                const count = Math.max(1, Math.ceil(duration / step));
                for (let i = 0; i <= count; i += 1) {
                    const beat = i === count ? clip.end : clip.start + Math.min(duration, i * step);
                    const value = Model.automationValueAt(auto, beat);
                    if (value == null) continue;
                    points.push({beat, value, curve: false});
                }
            }
            this.state.clipboardClip = {
                kind: 'automation',
                start: clip.start,
                end: clip.end,
                target: auto.target || 'vol',
                autoName: auto.name || spec.name,
                autoMin: spec.min,
                autoMax: spec.max,
                autoDef: spec.def,
                points
            };
            this.flash('已复制，长按空白处可粘贴');
        }

        snapVolumeClip(auto, clip) {
            const bpb = this.state.project.beatsPerBar || 4;
            const target = Math.round(clip.start / bpb) * bpb;
            if (Math.abs(target - clip.start) < 1e-6) {
                this.flash('已经在小节线上');
                return;
            }
            const duration = clip.end - clip.start;
            const next = (auto.clips || []).filter(item => item !== clip && item.start > target + 1e-6).sort((a, b) => a.start - b.start)[0];
            const length = Math.min(duration, next ? next.start - target : duration);
            if (length < 0.25) {
                this.flash('吸附后没有足够空间');
                return;
            }
            clip.start = target;
            clip.end = target + length;
            this.commit();
            this.buildStrips();
            this.arrange.render();
        }

        deleteVolumeClip(track, auto, clip) {
            const start = clip.start;
            const end = clip.end;
            auto.clips = (auto.clips || []).filter(item => item !== clip);
            const remaining = auto.clips || [];
            auto.points = (auto.points || []).filter(point => {
                if (point.beat < start - 1e-6 || point.beat > end + 1e-6) return true;
                return remaining.some(item => point.beat >= item.start - 1e-6 && point.beat <= item.end + 1e-6);
            });
            if (this.state.volumeEdit) this.closeVolumeEditor();
            this.commit();
            this.buildStrips();
            this.arrange.render();
            this.flash('已删除音量片段');
        }

        openAutomationPointMenu(track, auto, point, clientX, clientY) {
            const anchor = Widgets.el('span');
            anchor.style.cssText = 'position:absolute;width:1px;height:1px;';
            const rootRect = this.root.getBoundingClientRect();
            anchor.style.left = (clientX - rootRect.left) + 'px';
            anchor.style.top = (clientY - rootRect.top) + 'px';
            this.root.append(anchor);
            this.showMenu(anchor, [
                {label: point.curve ? '转成直线点' : '转成曲线点', action: () => {
                    point.curve = !point.curve;
                    this.commit();
                    this.arrange.render();
                }},
                {label: '删除点', action: () => {
                    auto.points = auto.points.filter(item => item !== point);
                    this.commit();
                    this.arrange.render();
                }}
            ]);
            setTimeout(() => anchor.remove(), 0);
        }

        openAudioClipPicker(track, beat, anchor) {
            const items = [];
            const seen = new Set();
            this.state.project.tracks.forEach(item => {
                (item.audio || []).forEach(clip => {
                    if (!clip.sampleId || seen.has(clip.sampleId)) return;
                    seen.add(clip.sampleId);
                    items.push({
                        label: '已有音频：' + (clip.name || clip.sampleId),
                        action: async () => {
                            try {
                                const record = await this.engine.sampleRecord(clip.sampleId);
                                if (!record || !record.bytes) { this.flash('找不到这个音频素材'); return; }
                                const buffer = await this.engine.ensureSample(clip.sampleId);
                                if (!buffer) { this.flash('音频素材解码失败'); return; }
                                this.seek(beat);
                                await this.addAudioClipFromBuffer(clip.name || '音频', buffer, null, clip.sampleId);
                            } catch (error) { this.flash('添加音频失败：' + ((error && error.message) || error)); }
                        }
                    });
                });
            });
            items.push({
                label: '上传音频文件…',
                action: async () => {
                    await this.importAudio(beat);
                }
            });
            this.showMenu(anchor, items);
        }

        addEffectVolumeClip(track, beat) {
            let auto = (track.automation || []).filter(item => item.target === 'volume')[0];
            if (!auto) {
                if (!Array.isArray(track.automation)) track.automation = [];
                auto = Model.createAutomation('volume', {target: 'volume', name: '音量', min: 0, max: 1.2, def: track.vol});
                track.automation.push(auto);
            }
            if (!Array.isArray(auto.clips)) auto.clips = [];
            const bpb = this.state.project.beatsPerBar || 4;
            const start = Math.max(0, Math.round((Number(beat) || 0) * 4) / 4);
            const length = this.availableClipLength(auto, start, bpb);
            if (length < 0.25) {
                this.flash('当前位置没有足够空间添加音量乐段');
                return;
            }
            auto.clips.push({id: Core.uid('aclip'), start, end: start + length});
            this.commit();
            this.buildStrips();
            this.arrange.render();
            this.flash('已添加音量自动化片段');
        }

        createClip(trackId, beat) {
            const track = this.state.project.tracks.filter(item => item.id === trackId)[0];
            if (!track) return;
            if (Model.trackType(track) === 'effect') {
                this.addEffectVolumeClip(track, beat);
                return;
            }
            if (Model.trackType(track) === 'audio') {
                this.flash('音频轨请选择音频片段');
                return;
            }
            const bpb = this.state.project.beatsPerBar;
            const start = Math.max(0, Math.round(Math.max(0, beat) * 4) / 4);
            const clips = Arrange.groupClips(track);
            if (clips.some(clip => start >= clip.start - 1e-6 && start < clip.end - 1e-6)) {
                this.flash('当前位置已被乐段占用');
                return;
            }
            const next = clips.filter(clip => clip.start > start + 1e-6).sort((a, b) => a.start - b.start)[0];
            const length = Math.min(bpb, next ? next.start - start : bpb);
            if (length < 0.25) {
                this.flash('当前位置没有足够空间添加乐段');
                return;
            }
            const end = start + length;
            if (!Array.isArray(track.clipRegions)) track.clipRegions = [];
            track.clipRegions.push({id: Core.uid('r'), start, end});
            this.state.project.bars = Math.max(this.state.project.bars, Math.ceil(end / bpb));
            this.state.activeTrackId = track.id;
            this.state.masterSelected = false;
            this.state.clipSel = {trackId, start, end, kind: 'notes'};
            this.state.audioSel = null;
            this.commit();
            this.refreshAll();
            this.flash('加了 1 小节空白乐段');
        }

        openNoteMenu(notes, clientX, clientY) {
            const el = Widgets.el;
            const track = this.activeTrack();
            if (!track || !notes || !notes.length) return;
            this.noteMenuNotes = notes;
            if (notes[0]) this.state.lastNoteDur = notes[0].dur;
            const menu = el('div', {class: 'gmw-clip-menu'});
            const add = (label, handler, disabled) => menu.append(el('button', {
                class: 'gmw-clip-item' + (disabled ? ' disabled' : ''), text: label,
                onclick: () => {
                    if (disabled) return;
                    menu.remove();
                    handler();
                }
            }));
            const done = () => {
                this.commit();
                this.roll.render();
                this.arrange.render();
            };
            add('复制', () => {
                const start = Math.min.apply(null, notes.map(note => note.start));
                const end = Math.max.apply(null, notes.map(note => note.start + note.dur));
                const span = Math.max(0.0625, end - start);
                notes.forEach(note => {
                    Model.addNote(track, note.pitch, note.start + span, note.dur, note.vel);
                });
                Model.sortNotes(track);
                done();
            });
            add('删除', () => {
                const ids = new Set(notes.map(note => note.id));
                track.notes = track.notes.filter(note => !ids.has(note.id));
                this.state.selection = [];
                done();
            });
            add('吸附', () => {
                Model.quantizeNotes(notes, this.state.snap || 0.25, 1);
                done();
            });
            add('更多…', () => this.buildMoreNoteMenu(track, notes, clientX, clientY));
            this.root.append(menu);
            this.placeMenu(menu, clientX + 24, clientY + 24, 150, 190);
            this.noteMenu = menu;
            const close = event => {
                if (menu.contains(event.target)) return;
                menu.remove();
                document.removeEventListener('pointerdown', close, true);
            };
            setTimeout(() => document.addEventListener('pointerdown', close, true), 0);
        }

        placeMenu(menu, clientX, clientY, width, height) {
            const rect = this.root.getBoundingClientRect();
            menu.style.left = Core.clamp(clientX - rect.left, 6, Math.max(6, rect.width - width - 6)) + 'px';
            menu.style.top = Core.clamp(clientY - rect.top, 6, Math.max(6, rect.height - height - 6)) + 'px';
        }

        buildMoreNoteMenu(track, notes, clientX, clientY) {
            const el = Widgets.el;
            const menu = el('div', {class: 'gmw-clip-menu'});
            const add = label => el('button', {
                class: 'gmw-clip-item', text: label,
                onclick: () => { menu.remove(); handler(label); }
            });
            const done = () => {
                this.commit();
                this.roll.render();
                this.arrange.render();
            };
            const handler = label => {
                if (label === '连奏') Model.legatoNotes(notes, 0.95);
                else if (label === '吸附到音阶') Model.snapNotesToScale(notes, this.state.project.key.root, this.state.project.key.mode, 1);
                else if (label === '人性化') Model.humanizeNotes(notes, 0.02, 0.12);
                else if (label === '时值 ×2') notes.forEach(note => { note.dur = Math.max(0.0625, note.dur * 2); });
                else if (label === '时值 ÷2') notes.forEach(note => { note.dur = Math.max(0.0625, note.dur / 2); });
                else if (label === '上移 1 半音') notes.forEach(note => { note.pitch = Core.clamp(note.pitch + 1, 0, 127); });
                else if (label === '下移 1 半音') notes.forEach(note => { note.pitch = Core.clamp(note.pitch - 1, 0, 127); });
                else if (label === '升八度') notes.forEach(note => { note.pitch = Core.clamp(note.pitch + 12, 0, 127); });
                else if (label === '降八度') notes.forEach(note => { note.pitch = Core.clamp(note.pitch - 12, 0, 127); });
                else if (label === '全选') {
                    this.state.selection = track.notes.map(note => ({trackId: track.id, noteId: note.id}));
                    this.roll.render();
                    return;
                }
                done();
            };
            ['连奏', '吸附到音阶', '人性化', '时值 ×2', '时值 ÷2', '上移 1 半音', '下移 1 半音', '升八度', '降八度', '全选'].forEach(label => menu.append(add(label)));
            this.root.append(menu);
            this.armMenu(menu);
            this.placeMenu(menu, clientX, clientY, 170, 360);
        }

        openClipMenu(track, clip, kind, clientX, clientY) {
            const bounds = this.clipBounds(kind, clip);
            const rel = (this.state.playhead || 0) - bounds.start;
            this.state.clipSel = {trackId: track.id, start: bounds.start, end: bounds.end, kind, clipId: clip.id || null, rel};
            this.state.clipReady = {trackId: track.id, start: bounds.start, end: bounds.end};
            if (kind === 'audio') this.state.audioSel = {trackId: track.id, clipId: clip.id};
            else this.state.audioSel = null;
            this.arrange.render();
            this.buildClipMenu(track, clip, kind, clientX, clientY, false);
        }

        buildClipMenu(track, clip, kind, clientX, clientY, more) {
            const el = Widgets.el;
            this.closeClipMenu();
            const bounds = this.clipBounds(kind, clip);
            const playhead = this.state.playhead || 0;
            const inside = playhead > bounds.start - 1e-6 && playhead < bounds.end - 1e-6;
            const item = (label, handler, disabled) => {
                const button = el('button', {
                    class: 'gmw-clip-item' + (disabled ? ' disabled' : ''), text: label,
                    onclick: () => {
                        if (disabled) return;
                        this.closeClipMenu();
                        handler();
                    }
                });
                return button;
            };

            const menu = el('div', {class: 'gmw-clip-menu'});
            if (!more) {
                menu.append(
                    item('编辑', () => this.openClip(track.id, clip, kind)),
                    item('复制', () => this.copyClip(track, clip, kind)),
                    item('吸附', () => this.snapClip(track, clip, kind)),
                    item('删除', () => this.deleteClip(track, clip, kind)),
                    item('更多…', () => this.buildClipMenu(track, clip, kind, clientX, clientY, true))
                );
            } else {
                menu.append(
                    item('切片', () => this.sliceClip(track, clip, kind), !inside),
                    item('合并', () => this.combineClip(track, clip, kind), !this.nextClip(track, clip, kind)),
                    item('静音', () => { track.mute = true; this.engine.sync(this.state.project); this.commit(); this.refreshAll(); }),
                    item('取消静音', () => { track.mute = false; this.engine.sync(this.state.project); this.commit(); this.refreshAll(); }),
                    item('取消循环', () => {}, true),
                    item('返回', () => this.buildClipMenu(track, clip, kind, clientX, clientY, false))
                );
            }

            const rect = this.root.getBoundingClientRect();
            const canvasRect = this.arrangeCanvas.getBoundingClientRect();
            const index = this.state.project.tracks.findIndex(item => item.id === track.id);
            const rowTop = index >= 0 ? this.arrange.rowOf(index + 1) : 0;
            const clipTop = canvasRect.top - rect.top + rowTop;
            const clipLeft = canvasRect.left - rect.left + this.arrange.xOf(bounds.start);
            this.root.append(menu);
            const menuW = menu.offsetWidth || 130;
            const menuH = menu.offsetHeight || 170;
            let top = clipTop - menuH - 8;
            if (top < 6) top = clipTop + (this.arrange.rowH || 54) + 8;
            top = Core.clamp(top, 6, Math.max(6, rect.height - menuH - 6));
            const left = Core.clamp(clipLeft, 6, Math.max(6, rect.width - menuW - 6));
            menu.style.left = Math.round(left) + 'px';
            menu.style.top = Math.round(top) + 'px';
            this.clipMenu = menu;
            this.clipOutside = event => {
                if (menu.contains(event.target)) return;
                this.closeClipMenu();
            };
            setTimeout(() => document.addEventListener('pointerdown', this.clipOutside, true), 0);
        }

        closeClipMenu() {
            if (this.clipMenu) {
                this.clipMenu.remove();
                this.clipMenu = null;
            }
            if (this.clipOutside) {
                document.removeEventListener('pointerdown', this.clipOutside, true);
                this.clipOutside = null;
            }
        }

        freeSlotAfter(track, start, length) {
            let target = Math.max(0, start);
            for (let guard = 0; guard < 64; guard += 1) {
                const segments = Arrange.groupClips(track)
                    .concat((track.audio || []).map(item => ({start: item.start, end: item.start + item.dur})))
                    .filter(segment => segment.start < target + length - 1e-6 && segment.end > target + 1e-6)
                    .sort((a, b) => b.end - a.end);
                if (!segments.length) break;
                target = segments[0].end;
            }
            return target;
        }

        copyClip(track, clip, kind) {
            const bounds = this.clipBounds(kind, clip);
            this.state.clipboardClip = this.snapshotClip(track, clip, kind);
            this.flash('已复制，长按空白处可粘贴');
        }

        deleteClip(track, clip, kind) {
            if (kind === 'audio') {
                track.audio = (track.audio || []).filter(item => item.id !== clip.id);
            } else if (clip.region) {
                track.clipRegions = (track.clipRegions || []).filter(item => item.id !== clip.id);
            } else {
                track.notes = track.notes.filter(note => !(note.start >= clip.start - 1e-6 && note.start < clip.end - 1e-6));
                track.clipCuts = (track.clipCuts || []).filter(cut => cut < clip.start - 1e-6 || cut > clip.end + 1e-6);
            }
            this.state.clipSel = null;
            this.state.audioSel = null;
            this.commit();
            this.refreshAll();
            this.flash('删掉了一段');
        }

        snapClip(track, clip, kind) {
            const bpb = this.state.project.beatsPerBar;
            const target = Math.round(clip.start / bpb) * bpb;
            const delta = target - clip.start;
            if (Math.abs(delta) < 1e-6) {
                this.flash('已经在小节线上');
                return;
            }
            if (kind === 'audio') {
                clip.start = target;
            } else if (clip.region) {
                const region = (track.clipRegions || []).filter(item => item.id === clip.id)[0];
                if (region) {
                    region.start += delta;
                    region.end += delta;
                }
            } else {
                this.clipNotes(track, clip).forEach(note => { note.start += delta; });
                Model.sortNotes(track);
            }
            this.commit();
            this.refreshAll();
            this.flash('吸附到第 ' + (target / bpb + 1) + ' 小节');
        }

        nextClip(track, clip, kind) {
            if (kind === 'audio') {
                const list = (track.audio || []).slice().sort((a, b) => a.start - b.start);
                return list.filter(item => item.start > clip.start + 1e-6)[0] || null;
            }
            const list = Arrange.groupClips(track);
            return list.filter(item => item.start > clip.start + 1e-6)[0] || null;
        }

        sliceClip(track, clip, kind) {
            const bounds = this.clipBounds(kind, clip);
            const at = this.state.playhead || 0;
            if (at <= bounds.start + 1e-6 || at >= bounds.end - 1e-6) {
                this.flash('播放线不在这一段里');
                return;
            }
            if (kind === 'notes' && clip.region) {
                const region = (track.clipRegions || []).filter(item => item.id === clip.id)[0];
                if (region) {
                    track.clipRegions.push({id: Core.uid('r'), start: at, end: region.end});
                    region.end = at;
                }
                this.commit();
                this.refreshAll();
                this.flash('在播放线切开了空白乐段');
                return;
            }
            if (kind === 'audio') {
                const rest = bounds.end - at;
                const rate = Math.pow(2, Core.clamp(Number(clip.pitch) || 0, -24, 24) / 12) * Core.clamp(Number(clip.speed) || 1, 0.25, 4);
                const offset = (clip.offset || 0) + Core.beatToTime(at - clip.start, this.state.project.bpm) * rate;
                const total = Math.max(1, clip.peaks.length);
                const cut = Math.max(1, Math.min(total - 1, Math.round(((at - clip.start) / clip.dur) * total)));
                const right = Model.createAudioClip({
                    sampleId: clip.sampleId, name: clip.name, start: at, dur: rest, offset,
                    gain: clip.gain, pitch: clip.pitch, speed: clip.speed, reverse: clip.reverse,
                    peaks: clip.peaks.slice(cut)
                });
                clip.dur = at - clip.start;
                clip.peaks = clip.peaks.slice(0, cut);
                track.audio.push(right);
            } else {
                const extra = [];
                const leftId = this.ensureClipId(track, clip);
                const rightId = Core.uid('clip');
                this.clipNotes(track, clip).forEach(note => {
                    if (note.start < at - 1e-6 && note.start + note.dur > at + 1e-6) {
                        const rest = note.start + note.dur - at;
                        note.dur = at - note.start;
                        note.clipId = leftId;
                        const piece = Model.makeNote(note.pitch, at, rest, note.vel);
                        piece.clipId = rightId;
                        extra.push(piece);
                    }
                });
                if (!extra.length) {
                    this.flash('播放线那里没有跨越的音符');
                    return;
                }
                track.notes = track.notes.concat(extra);
                Model.sortNotes(track);
            }
            if (!Array.isArray(track.clipCuts)) track.clipCuts = [];
            if (!track.clipCuts.some(cut => Math.abs(cut - at) < 1e-6)) track.clipCuts.push(at);
            this.commit();
            this.refreshAll();
            this.flash('在播放线切开了片段');
        }

        combineClip(track, clip, kind) {
            const next = this.nextClip(track, clip, kind);
            if (!next) {
                this.flash('后面没有可以合并的片段');
                return;
            }
            const target = this.clipBounds(kind, clip).end;
            if (kind === 'audio') {
                next.start = target;
            } else {
                const delta = target - next.start;
                this.clipNotes(track, next).forEach(note => { note.start += delta; });
                Model.sortNotes(track);
                track.clipCuts = (track.clipCuts || []).filter(cut => cut <= clip.start + 1e-6 || cut >= next.start + delta + 1e-6);
            }
            this.commit();
            this.refreshAll();
            this.flash('和下一段合并');
        }

        deleteSelectedAudio() {
            const sel = this.state.audioSel;
            if (!sel) {
                this.flash('先在编曲视图点选一个音频片段');
                return;
            }
            const track = this.state.project.tracks.filter(t => t.id === sel.trackId)[0];
            if (!track || !Array.isArray(track.audio)) return;
            const before = track.audio.length;
            track.audio = track.audio.filter(clip => clip.id !== sel.clipId);
            if (track.audio.length === before) return;
            this.state.audioSel = null;
            this.commit();
            this.refreshAll();
            this.flash('已删除音频片段');
        }

        clearAllAutomation() {
            const project = this.state.project;
            const total = project.tracks.reduce((sum, track) => sum + ((track.automation || []).length), 0);
            if (!total) {
                this.flash('还没有自动化');
                return;
            }
            if (!window.confirm('清空全部 ' + total + ' 条自动化的点？')) return;
            project.tracks.forEach(track => {
                (track.automation || []).forEach(auto => { auto.points = []; });
            });
            this.commit();
            this.refreshAll();
            this.flash('已清空自动化点');
        }

        splitAtPlayhead() {
            const count = Model.splitAtBeat(this.state.project, this.state.playhead || 0);
            if (!count) {
                this.flash('播放头附近没有跨过去的音符或音频');
                return;
            }
            this.commit();
            this.refreshAll();
            this.flash('在播放头拆开了 ' + count + ' 处');
        }

        async connectMidi() {
            const nav = typeof navigator !== 'undefined' ? navigator : null;
            if (!nav || !nav.requestMIDIAccess) {
                this.flash('这个浏览器不支持 Web MIDI');
                return;
            }
            try {
                const access = await nav.requestMIDIAccess({sysex: false});
                const inputs = Array.from(access.inputs.values());
                if (!inputs.length) {
                    this.flash('没发现 MIDI 输入设备');
                    return;
                }
                inputs.forEach(input => {
                    input.onmidimessage = event => this.onMidiMessage(event.data);
                });
                this.midiAccess = access;
                this.state.midiStatus = inputs.length + ' 个输入';
                this.flash('已连接 ' + inputs.length + ' 个 MIDI 输入：' + inputs.map(i => i.name).join('、'));
            } catch (error) {
                this.flash('MIDI 连接失败：' + ((error && error.message) || error));
            }
        }

        onMidiMessage(data) {
            if (!data || data.length < 2) return;
            const status = data[0] & 0xf0;
            const pitch = data[1];
            const velocity = data.length > 2 ? data[2] : 100;
            if (status === 0xB0) {
                const cc = data[1];
                const raw = data.length > 2 ? data[2] : 0;
                this.lastCc = cc;
                if (this.midiLearn) {
                    this.bindMidi(this.midiLearn, cc);
                    this.midiLearn = null;
                    return;
                }
                this.applyCc(cc, raw / 127);
                return;
            }
            if (status === 0x90 && velocity > 0) this.notePressed(pitch);
            else if (status === 0x80 || (status === 0x90 && velocity === 0)) this.noteReleased(pitch);
        }

        insertBars(bars) {
            const project = this.state.project;
            const bpb = project.beatsPerBar;
            const at = Math.floor((this.state.playhead || 0) / bpb) * bpb;
            Model.insertSpace(project, at, bars * bpb);
            this.commit();
            this.refreshAll();
            this.flash('在第 ' + (at / bpb + 1) + ' 小节插入 ' + bars + ' 小节');
        }

        deleteBars(bars) {
            const project = this.state.project;
            const bpb = project.beatsPerBar;
            const at = Math.floor((this.state.playhead || 0) / bpb) * bpb;
            Model.deleteSpace(project, at, bars * bpb);
            this.commit();
            this.refreshAll();
            this.flash('删掉了第 ' + (at / bpb + 1) + ' 小节起的 ' + bars + ' 小节');
        }

        setBeatsPerBar(beats) {
            const project = this.state.project;
            project.beatsPerBar = Core.clamp(Math.round(beats) || 4, 2, 12);
            this.state.loop.end = Model.totalBeats(project);
            this.commit();
            this.refreshAll();
            this.flash('拍号改成每小节 ' + project.beatsPerBar + ' 拍');
        }

        applyTemplate(key) {
            const template = Model.TEMPLATES[key];
            if (!template) return;
            if (this.state.project.tracks.some(track => track.notes.length) &&
                !window.confirm('套用「' + template.name + '」会替换现在的工程，继续？')) {
                return;
            }
            this.setProject(Model.applyTemplate(key));
            this.flash('已套用模板：' + template.name);
        }

        copyToNextBar() {
            const track = this.activeTrack();
            if (!track || !track.notes.length) {
                this.flash('这条轨还没有音符');
                return;
            }
            const bpb = this.state.project.beatsPerBar;
            const limit = Model.totalBeats(this.state.project);
            const copy = [];
            track.notes.forEach(note => {
                const bar = Math.floor(note.start / bpb);
                const next = (bar + 1) * bpb + (note.start - bar * bpb);
                if (next + note.dur > limit) return;
                copy.push(Model.addNote(track, note.pitch, next, note.dur, note.vel));
            });
            if (!copy.length) {
                this.flash('已经到工程结尾了，先把小节数改大');
                return;
            }
            this.state.selection = copy.map(note => ({trackId: track.id, noteId: note.id}));
            this.commit();
            this.refreshAll();
        }

        call(name, ...args) {
            const fn = this.callbacks[name];
            if (typeof fn !== 'function') {
                this.flash('这个动作在当前宿主里不可用');
                return;
            }
            try {
                const result = fn(this);
                if (result && typeof result.catch === 'function') {
                    result.catch(error => this.flash(String((error && error.message) || error)));
                }
            } catch (error) {
                this.flash(String((error && error.message) || error));
            }
        }

        callProject(id) {
            const fn = this.callbacks.openProjectById;
            if (typeof fn !== 'function') {
                this.flash('当前宿主不能打开作品里的文件');
                return;
            }
            Promise.resolve(fn(id, this)).then(() => {
                this.closeDrawers();
                this.flash('工程已打开');
            }).catch(error => this.flash('打开失败：' + ((error && error.message) || error)));
        }

        notifyError(text) {
            const message = String(text || '错误');
            const notify = typeof window !== 'undefined' ? window.__GMW_NOTIFY__ : null;
            if (notify) {
                try {
                    if (typeof notify.error === 'function') { notify.error(message); return; }
                    if (typeof notify.warn === 'function') { notify.warn(message); return; }
                } catch (error) {
                }
            }
            const toast = this.errorToast;
            if (!toast) { this.flash(message); return; }
            toast.textContent = message;
            toast.hidden = false;
            clearTimeout(this.errorToastTimer);
            this.errorToastTimer = setTimeout(() => { toast.hidden = true; }, 5000);
        }

        flash(text) {
            const toast = this.toast;
            toast.textContent = text;
            toast.hidden = false;
            clearTimeout(this.toastTimer);
            this.toastTimer = setTimeout(() => { toast.hidden = true; }, 2400);
        }


        setProject(project, samples) {
            if (samples !== undefined) this.engine.replaceProjectSamples(samples);
            this.engine.stop(false);
            this.playing = false;
            this.stopFrame();
            this.windowParts.forEach(part => {
                if (part.kind === 'fx') this.callbacks.closeFx?.(part.trackId);
            });
            this.state.project = project;
            if (this.projectRoot) this.openProjectTab('project');
            this.state.selection = [];
            this.state.clipSel = null;
            this.state.masterSelected = false;
            this.state.activeTrackId = (project.tracks[0] && project.tracks[0].id) || null;
            this.state.playhead = 0;
            this.state.loop = {on: false, start: 0, end: Model.totalBeats(project)};
            this.history.reset(project);
            this.projectTab = 'project';
            this.refreshAll();
            this.setPlayIcon(false);
            if (typeof this.callbacks.projectReplaced === 'function') {
                this.callbacks.projectReplaced();
            }
        }

        exportProject() {
            return Model.serialize(this.state.project);
        }

        markProjectSaved(timestamp) {
            this.state.project.lastSavedAt = Number(timestamp) || Date.now();
            this.updateTitle();
            this.updateCounter();
            if (this.lastSavedEl && this.lastSavedEl.isConnected) {
                this.lastSavedEl.textContent = Panels.fmtDate(this.state.project.lastSavedAt);
            }
        }

        sampleIdsOfProject(project) {
            const ids = [];
            (project.tracks || []).forEach(track => {
                (track.audio || []).forEach(clip => { if (clip.sampleId && ids.indexOf(clip.sampleId) < 0) ids.push(clip.sampleId); });
                Object.keys(track.drumSamples || {}).forEach(key => {
                    const id = track.drumSamples[key];
                    if (id && ids.indexOf(id) < 0) ids.push(id);
                });
            });
            return ids;
        }

        async exportZip() {
            try {
                const ids = this.sampleIdsOfProject(this.state.project);
                const doc = JSON.parse(Model.serialize(this.state.project));
                doc.audioFiles = {};
                const entries = [];
                for (let i = 0; i < ids.length; i += 1) {
                    const id = ids[i];
                    const record = (this.engine.sampleRecord && await this.engine.sampleRecord(id)) || await Samples.get(id);
                    if (!record || !record.bytes) continue;
                    const name = String(record.name || 'audio-' + (i + 1)).replace(/[\\/:*?"<>|]/g, '_').slice(0, 80) || 'audio';
                    const filename = 'audio/' + String(i + 1).padStart(2, '0') + '-' + name;
                    doc.audioFiles[id] = filename;
                    entries.push({name: filename, bytes: record.bytes instanceof Uint8Array ? record.bytes : new Uint8Array(record.bytes)});
                }
                const json = new TextEncoder().encode(JSON.stringify(doc, null, 2));
                const zip = Zip.build([{name: 'project.json', bytes: json}].concat(entries));
                const blob = new Blob([zip], {type: 'application/zip'});
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = (this.state.project.title || 'project').replace(/[\\/:*?"<>|]/g, '_') + '.zip';
                document.body.append(a);
                a.click();
                a.remove();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
                this.flash('已导出 ZIP');
            } catch (error) {
                this.flash('ZIP 导出失败');
            }
        }

        openZipPicker() {
            const input = document.createElement('input');
            input.type = 'file';
            input.accept = '.zip,application/zip';
            input.style.display = 'none';
            document.body.append(input);
            input.addEventListener('change', async () => {
                const file = input.files && input.files[0];
                input.remove();
                if (file) await this.importZip(file);
            });
            input.click();
        }

        async importZip(file) {
            try {
                if (!file) return;
                if (file.size > 300 * 1024 * 1024) {
                    this.flash('ZIP 文件过大');
                    return;
                }
                const bytes = new Uint8Array(await file.arrayBuffer());
                let entries;
                try {
                    entries = Zip.parse(bytes);
                } catch (error) {
                    this.flash('这是错误的 ZIP 文件');
                    return;
                }
                if (!Array.isArray(entries) || entries.length > 1000) {
                    this.flash('这是错误的 ZIP 文件');
                    return;
                }
                let total = 0;
                entries.forEach(entry => { total += entry.bytes.length; });
                if (total > 300 * 1024 * 1024) {
                    this.flash('ZIP 文件过大');
                    return;
                }
                const projectEntry = entries.filter(entry => entry.name === 'project.json')[0];
                if (!projectEntry) {
                    this.flash('ZIP 中缺少 project.json');
                    return;
                }
                const text = new TextDecoder().decode(projectEntry.bytes);
                let doc;
                try {
                    doc = JSON.parse(text);
                } catch (error) {
                    this.flash('这是错误的工程文件');
                    return;
                }
                let project;
                try {
                    project = Model.deserialize(text);
                } catch (error) {
                    this.flash('这是错误的工程文件');
                    return;
                }
                const audioFiles = (doc && doc.audioFiles) || {};
                const map = new Map();
                for (const id of Object.keys(audioFiles)) {
                    const path = String(audioFiles[id]);
                    const entry = entries.filter(item => item.name === path)[0];
                    if (!entry) continue;
                    const bytes = entry.bytes.slice().buffer;
                    try {
                        const ac = this.engine.ensure();
                        const buffer = await Promise.race([
                            ac.decodeAudioData(bytes.slice(0)),
                            new Promise((resolve, reject) => setTimeout(() => reject(new Error('decode-timeout')), 20000))
                        ]);
                        if (!buffer || !buffer.length || !buffer.numberOfChannels || (buffer.duration != null && !(buffer.duration > 0))) throw new Error('bad-audio');
                    } catch (error) {
                        this.flash('这是错误的音频文件');
                        return;
                    }
                    map.set(id, {bytes, name: path.split('/').pop()});
                }
                for (const [id, record] of map) await Samples.put(id, record.bytes, record.name);
                this.setProject(project, map);
                this.flash('已导入 ZIP：' + (file.name || ''));
            } catch (error) {
                this.flash('ZIP 导入失败');
            }
        }

        destroy() {
            this.cancelPendingPlay();
            this.engine.dispose();
            this.stopFrame();
            this.stopMeters();
            clearTimeout(this.toastTimer);
            if (this.soloCheckTimer) { clearInterval(this.soloCheckTimer); this.soloCheckTimer = null; }
            if (this.closeViz) this.closeViz();
            if (this.closeDrawers) this.closeDrawers();
            if (this.closeCtrlMenu) this.closeCtrlMenu();
            if (this.closeChoiceMenu) this.closeChoiceMenu();
            if (this.closeAddClip) this.closeAddClip();
            if (this.closeClipMenu) this.closeClipMenu();
            if (this.closeBpmPanel) this.closeBpmPanel();
            if (this.drawerOutside) document.removeEventListener('pointerdown', this.drawerOutside, true);
            if (this.resizeObserver) this.resizeObserver.disconnect();
            if (this.windowResize) window.removeEventListener('resize', this.windowResize);
            if (this.themeObserver) this.themeObserver.disconnect();
            if (this.themeMedia && this.themeMedia.removeEventListener) {
                this.themeMedia.removeEventListener('change', this.themeMediaHandler);
            }
            if (this.fullscreenHandler) {
                document.removeEventListener('fullscreenchange', this.fullscreenHandler);
                document.removeEventListener('webkitfullscreenchange', this.fullscreenHandler);
            }
            if (this.root) this.root.remove();
            this.autoSave = () => {};
        }
    }

    return {Workshop, GRID_OPTIONS};
})();


/* GMW · Gandi 3 插件接入：面板、入口、命令、菜单、保存/导出 */
(() => {
    const PLUGIN_ID = 'studio.music-workshop';
    const SETTINGS_PROJECT = 'project';
    const SETTINGS_FILE_ID = 'projectFileId';

    const ICON = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" ' +
        'stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
        '<path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/></svg>';

    const download = (name, bytes, type) => {
        const blob = new Blob([bytes], {type: type || 'application/octet-stream'});
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = name;
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
    };

    const readFile = file => new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error || new Error('读取文件失败'));
        if (file.name && /\.(mid|midi)$/i.test(file.name)) reader.readAsArrayBuffer(file);
        else reader.readAsText(file);
    });

    const pickFile = (accept) => new Promise(resolve => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = accept;
        input.style.display = 'none';
        document.body.append(input);
        input.addEventListener('change', () => {
            const file = input.files && input.files[0];
            input.remove();
            resolve(file || null);
        });
        input.click();
    });

    const timestamp = () => {
        const now = new Date();
        const pad = n => (n < 10 ? '0' : '') + n;
        return now.getFullYear() + pad(now.getMonth() + 1) + pad(now.getDate()) + '-' +
            pad(now.getHours()) + pad(now.getMinutes());
    };

    window.GandiMusicWorkshop = {
        id: PLUGIN_ID,
        name: 'Gandi3 音乐编辑器 Plus',
        description: '在 Gandi 里编曲：多轨钢琴卷帘、合成器、鼓机、生成器，导出 WAV / MIDI',
        credits: ['基于 Gandi 3 编辑器插件 SDK'],

        setup(ctx) {
            const api = ctx.editor;
            if (!api || String(api.apiVersion || '').split('.')[0] !== '1') {
                throw new Error('Gandi3 音乐编辑器 Plus 需要 Editor SDK 1.x');
            }
            if (typeof window !== 'undefined' && api.notifications) window.__GMW_NOTIFY__ = api.notifications;

            const settings = ctx.settings;
            let project = null;
            let ui = null;
            let saveTimer = null;

            const loadStored = () => {
                if (settings.get('restore', true) === false) return null;
                const raw = settings.get(SETTINGS_PROJECT, null);
                if (!raw) return null;
                try {
                    return Model.deserialize(raw);
                } catch (error) {
                    console.warn('[Gandi3 音乐编辑器 Plus] 上次工程读取失败', error);
                    return null;
                }
            };

            const persist = () => {
                if (!ui) return;
                try {
                    ui.state.project.lastSavedAt = Date.now();
                    settings.set(SETTINGS_PROJECT, ui.exportProject());
                } catch (error) {
                    console.warn('[Gandi3 音乐编辑器 Plus] 自动保存失败', error);
                }
            };

            const scheduleSave = () => {
                if (settings.get('autosave', true) === false) return;
                if (saveTimer) clearTimeout(saveTimer);
                saveTimer = setTimeout(() => { saveTimer = null; persist(); }, 1200);
            };

            const currentTarget = () => {
                const id = api.targets.currentId();
                if (id) return id;
                const first = api.targets.list().filter(t => !t.isStage)[0];
                return first ? first.id : null;
            };


            const callbacks = {
                saveProject: async () => {
                    if (!ui) return;
                    const text = ui.exportProject();
                    const files = api.files;
                    const existingId = settings.get(SETTINGS_FILE_ID, null);
                    try {
                        let entry = null;
                        if (existingId) entry = files.list().filter(f => f.id === existingId)[0] || null;
                        if (!entry) {
                            entry = files.create('GME+ 工程', 'Json', text, {owner: '', folder: ''});
                            settings.set(SETTINGS_FILE_ID, entry.id);
                        } else {
                            files.writeText(entry.id, text);
                        }
                        ui.state.project.lastSavedAt = Date.now();
                        if (ui.drawers.project) ui.openProjectTab('project');
                        api.notifications.success('工程已保存到作品里的「GME+ 工程」');
                    } catch (error) {
                        api.notifications.error('保存失败：' + (error && error.message || error));
                    }
                },

                listProjects: async () => {
                    const files = api.files.list();
                    return files.filter(file => {
                        const name = file.fileName || file.name || '';
                        return file.kind === 'Json' || /\.json$/i.test(name);
                    }).map(file => ({
                        id: file.id,
                        name: file.name || file.fileName || '未命名工程',
                        size: file.size || 0
                    }));
                },

                openProjectById: async id => {
                    if (!ui) return;
                    try {
                        const text = api.files.readText(id);
                        const next = Model.deserialize(text);
                        ui.setProject(next);
                    } catch (error) {
                        api.notifications.error('这是错误的工程文件');
                    }
                },

                openProject: async () => {
                    if (!ui) return;
                    const file = await pickFile('.json,application/json');
                    if (!file) return;
                    if (file.size > 50 * 1024 * 1024) {
                        api.notifications.error('工程文件过大');
                        return;
                    }
                    try {
                        const text = await readFile(file);
                        const next = Model.deserialize(text);
                        ui.setProject(next);
                        api.notifications.success('已打开工程：' + file.name);
                    } catch (error) {
                        api.notifications.error('这是错误的工程文件');
                    }
                },


                importMidiTracks: async () => {
                    if (!ui) return;
                    const file = await pickFile('.mid,.midi,audio/midi');
                    if (!file) return;
                    if (file.size > 20 * 1024 * 1024) {
                        api.notifications.error('MIDI 文件过大');
                        return;
                    }
                    try {
                        const buffer = await readFile(file);
                        const parsed = Midi.parse(new Uint8Array(buffer));
                        parsed.tracks.forEach(item => {
                            const track = Model.addTrack(ui.state.project, {name: item.name, inst: item.inst});
                            item.notes.forEach(note => Model.addNote(track, note.pitch, note.start, note.dur, note.vel));
                            Model.sortNotes(track);
                        });
                        ui.commit();
                        ui.refreshAll();
                        api.notifications.success('已新建 ' + parsed.tracks.length + ' 条轨道（原有轨道保留）');
                    } catch (error) {
                        api.notifications.error('MIDI 导入失败：' + (error && error.message || error));
                    }
                },

                exportMidiTrack: async trackId => {
                    if (!ui) return;
                    const track = ui.state.project.tracks.filter(item => item.id === trackId)[0];
                    if (!track) return;
                    const bytes = Midi.write(Object.assign({}, ui.state.project, {tracks: [track]}));
                    const name = 'GME+-' + track.name + '-' + timestamp();
                    try {
                        const entry = api.files.create(name, 'File', '', {owner: '', folder: ''}, 'mid');
                        api.files.writeBytes(entry.id, bytes);
                        api.files.open(entry.id);
                        api.notifications.success('轨道 MIDI 已放进作品：' + name + '.mid');
                    } catch (error) {
                        download(name + '.mid', bytes, 'audio/midi');
                        api.notifications.warn('写进作品失败，已改为下载：' + (error && error.message || error));
                    }
                },

                importMidi: async () => {
                    const file = await pickFile('.mid,.midi,audio/midi');
                    if (!file) return;
                    if (file.size > 20 * 1024 * 1024) {
                        api.notifications.error('MIDI 文件过大');
                        return;
                    }
                    try {
                        const buffer = await readFile(file);
                        const next = Midi.parse(new Uint8Array(buffer));
                        ui.setProject(next);
                        api.notifications.success('已导入 ' + file.name + '（' + next.tracks.length + ' 轨）');
                    } catch (error) {
                        api.notifications.error('MIDI 导入失败：' + (error && error.message || error));
                    }
                },

                exportStems: async () => {
                    if (!ui) return;
                    const projectNow = ui.state.project;
                    if (!projectNow.tracks.length) {
                        api.notifications.error('还没有轨道');
                        return;
                    }
                    const loop = ui.state.loop;
                    const useRange = !!(ui.state.exportRange && loop.on);
                    const fromBeat = useRange ? loop.start : 0;
                    const toBeat = useRange ? loop.end : Model.totalBeats(projectNow);
                    const seconds = Core.beatToTime(toBeat - fromBeat, projectNow.bpm) + 1.6;
                    if (seconds > 240) {
                        api.notifications.error('导出范围太长（' + Math.round(seconds) + ' 秒），先把小节数或循环区改小');
                        return;
                    }
                    let go = true;
                    try {
                        go = await api.notifications.confirm({
                            title: '导出分轨',
                            body: '会渲染 ' + projectNow.tracks.length + ' 条轨道，然后逐条下载 WAV。浏览器可能会拦截连续下载，允许即可。',
                            okLabel: '开始导出'
                        });
                    } catch (error) {
                        go = true;
                    }
                    if (!go) return;
                    const notice = api.notifications.loading('正在渲染分轨…');
                    const sampleRate = Core.clamp(Number(settings.get('exportRate', 44100)) || 44100, 8000, 96000);
                    try {
                        await ui.engine.loadSamples(projectNow);
                        for (let i = 0; i < projectNow.tracks.length; i += 1) {
                            const track = projectNow.tracks[i];
                            const buffer = await ui.engine.render(projectNow, {
                                sampleRate, onlyTrackId: track.id, fromBeat, toBeat, masterFx: false
                            });
                            const channels = [];
                            for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
                                channels.push(buffer.getChannelData(channel));
                            }
                            const bytes = Wav.encode(channels, buffer.sampleRate);
                            const safe = (track.name || '轨道').replace(/[\\/:*?"<>|]/g, '_');
                            download('GME+-' + safe + '.wav', bytes, 'audio/wav');
                            await new Promise(resolve => setTimeout(resolve, 200));
                        }
                        api.notifications.success('导出了 ' + projectNow.tracks.length + ' 条分轨', {id: notice});
                    } catch (error) {
                        api.notifications.error('分轨导出失败：' + (error && error.message || error), {id: notice});
                    }
                },

                exportMidi: async () => {
                    if (!ui) return;
                    const bytes = Midi.write(ui.state.project);
                    const name = 'GME+-' + timestamp();
                    try {
                        const entry = api.files.create(name, 'File', '', {owner: '', folder: ''}, 'mid');
                        api.files.writeBytes(entry.id, bytes);
                        api.files.open(entry.id);
                        api.notifications.success('MIDI 已放进作品：' + name + '.mid');
                    } catch (error) {
                        download(name + '.mid', bytes, 'audio/midi');
                        api.notifications.warn('写进作品失败，已改为下载：' + (error && error.message || error));
                    }
                },

                exportWav: async () => {
                    if (!ui) return;
                    const targetId = currentTarget();
                    if (!targetId) {
                        api.notifications.error('先选中一个角色，导出的音频要放进它里面');
                        return;
                    }
                    const projectNow = ui.state.project;
                    const loop = ui.state.loop;
                    const useRange = !!(ui.state.exportRange && loop.on);
                    const fromBeat = useRange ? loop.start : 0;
                    const toBeat = useRange ? loop.end : Model.totalBeats(projectNow);
                    const seconds = Core.beatToTime(toBeat - fromBeat, projectNow.bpm) + 1.6;
                    if (seconds > 240) {
                        api.notifications.error('太长了（' + Math.round(seconds) + ' 秒），先把小节数改小一点（上限 240 秒）');
                        return;
                    }
                    let ok = true;
                    try {
                        ok = await api.notifications.confirm({
                            title: '导出 WAV 到当前角色',
                            body: '会离线渲染整首（约 ' + seconds.toFixed(1) + ' 秒），完成后作为一个声音素材加进角色。',
                            okLabel: '开始渲染'
                        });
                    } catch (error) {
                        ok = true;
                    }
                    if (!ok) return;
                    const notice = api.notifications.loading('正在渲染音频…');
                    try {
                        await ui.engine.loadSamples(projectNow);
                        const sampleRate = Core.clamp(Number(settings.get('exportRate', 44100)) || 44100, 8000, 96000);
                        const buffer = await ui.engine.render(projectNow, {sampleRate, fromBeat, toBeat});
                        if (api.lifecycle.disposed) return;
                        const channels = [];
                        for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
                            channels.push(buffer.getChannelData(channel));
                        }
                        const bytes = Wav.encode(channels, buffer.sampleRate);
                        const file = new File([bytes], 'GME+-' + timestamp() + '.wav', {type: 'audio/wav'});
                        const importedName = await api.assets.import(targetId, 'sound', file);
                        api.notifications.success('已加入声音素材：' + (importedName || file.name), {id: notice});
                    } catch (error) {
                        api.notifications.error('导出失败：' + (error && error.message || error), {id: notice});
                    }
                }
            };


            const openWorkshop = () => ctx.openPanel('main', true);

            ctx.registerPanel('main', 'Gandi3 音乐编辑器 Plus', host => {
                if (ui) {
                    try { ui.destroy(); } catch (error) { }
                    ui = null;
                }
                if (!project) project = loadStored();
                if (!project) {
                    project = typeof DefaultSong !== 'undefined'
                        ? Model.deserialize(JSON.stringify(DefaultSong))
                        : Model.demoProject();
                }
                ui = new UI.Workshop({
                    host,
                    editor: api,
                    project,
                    callbacks
                });
                ui.autoSave = scheduleSave;
                ui.metronomeOn = false;
                ui.roll.renderVelocity();
                project = ui.state.project;

                return () => {
                    persist();
                    if (ui) project = ui.state.project;
                    if (ui) ui.destroy();
                    ui = null;
                };
            });

            ctx.registerEntry({
                id: 'open',
                label: 'Gandi3 音乐编辑器 Plus',
                icon: ICON,
                onClick: openWorkshop
            });

            api.commands.register({
                id: 'open',
                label: '打开 Gandi3 音乐编辑器 Plus',
                group: 'Gandi3 音乐编辑器 Plus',
                shortcut: 'ctrl+alt+shift+m',
                run: openWorkshop
            });

            try {
                api.menus.register({
                    id: 'music-workshop',
                    scope: 'sound.list',
                    provide: () => [{
                        label: '在 Gandi3 音乐编辑器 Plus 里编曲…',
                        onClick: openWorkshop
                    }]
                });
            } catch (error) {
                console.warn('[Gandi3 音乐编辑器 Plus] 挂声音列表菜单失败', error);
            }

            ctx.registerSettings('Gandi3 音乐编辑器 Plus', [
                {
                    key: 'restore',
                    label: '打开时恢复上次的工程',
                    hint: '关掉后每次打开都是一份示例工程',
                    type: 'switch',
                    value: true
                },
                {
                    key: 'exportRate',
                    label: '导出 WAV 的采样率',
                    hint: '44.1 kHz 最通用，48 kHz 文件更大',
                    type: 'select',
                    value: 44100,
                    options: [{label: '44.1 kHz', value: 44100}, {label: '48 kHz', value: 48000}]
                },
                {
                    key: 'autosave',
                    label: '自动保存到本机',
                    hint: '改动后 1 秒存进这台浏览器，换机器不会带过去',
                    type: 'switch',
                    value: true,
                    onChange: value => {
                        if (value) persist();
                    }
                }
            ]);

            return () => {
                if (saveTimer) clearTimeout(saveTimer);
                persist();
                if (ui) {
                    try { ui.destroy(); } catch (error) { }
                    ui = null;
                }
            };
        }
    };
})();


if (typeof window !== 'undefined') {
    window.__GMW__ = {Core, Theory, Model, Midi, Wav, Engine, Widgets, PianoRoll, Arrange, Keyboard, Panels, UI, Zip, version: '1.0.3'};
}
})();
