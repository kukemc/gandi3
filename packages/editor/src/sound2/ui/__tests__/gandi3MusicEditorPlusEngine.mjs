/* Run: node src/sound2/ui/__tests__/gandi3MusicEditorPlusEngine.mjs */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';

const {window} = new JSDOM('', {runScripts: 'outside-only'});
window.eval(readFileSync(new URL('../../../../public/gandi3-music-editor-plus.js', import.meta.url), 'utf8'));
const {Engine, Model, Midi} = window.__GMW__;

const project = Model.createProject({bpm: 120, bars: 8});
const lead = Model.addTrack(project, {name: 'lead'});
const muted = Model.addTrack(project, {name: 'muted'});
const other = Model.addTrack(project, {name: 'not soloed'});
lead.notes = [Model.makeNote(60, 1, 2, 0.8), Model.makeNote(62, 3, 3, 0.8), Model.makeNote(64, 4, 1, 0.8)];
lead.audio = [{sampleId: 'clip', start: 1, dur: 4, offset: 0.25, gain: 1}];
lead.automation = [{target: 'vol', points: [{beat: 0, value: 0}, {beat: 8, value: 0.8}]}];
muted.mute = true;
muted.notes = other.notes = [Model.makeNote(65, 2, 1, 0.8)];
muted.automation = other.automation = [{target: 'vol', points: [{beat: 2, value: 0}, {beat: 3, value: 1}]}];
lead.solo = true;
[lead, muted, other].forEach(track => { track.fx = []; });

const automation = [];
const sourceStarts = [];
const contextLengths = [];
const parameter = () => ({value: 0, setValueAtTime: (v, t) => automation.push(['set', v, t]),
    linearRampToValueAtTime: (v, t) => automation.push(['ramp', v, t])});
const node = () => new Proxy({connect() {}}, {get(obj, prop) { return obj[prop] ??= parameter(); }});
window.OfflineAudioContext = class {
    constructor(channels, frames, sampleRate) { this.sampleRate = sampleRate; this.destination = node(); contextLengths.push(frames); }
    createBuffer(channels, length) { return {getChannelData: () => new Float32Array(length)}; }
    createBufferSource() { return {...node(), start: (...args) => sourceStarts.push(args)}; }
    createGain() { return node(); }
    createAnalyser() { return node(); }
    createBiquadFilter() { return node(); }
    createStereoPanner() { return node(); }
    createDynamicsCompressor() { return node(); }
    createConvolver() { return node(); }
    startRendering() { return Promise.resolve(); }
};
const engine = new Engine.MusicEngine();
engine.currentBpm = 60; // offline clip offsets and durations must use the project tempo
engine.buffers.set('clip', {duration: 10});
const notes = [];
engine.voice = (track, note, when) => notes.push([track.name, note.pitch, note.dur, when]);
await engine.render(project, {fromBeat: 2, toBeat: 4, tail: 0, sampleRate: 1000});
assert.deepEqual(contextLengths, [1000]);
assert.deepEqual(sourceStarts, [[0, 0.75, 1]]);
assert.deepEqual(notes, [['lead', 60, 1, 0], ['lead', 62, 1, 0.5]]);
assert.deepEqual(automation, [['set', 0.2, 0], ['ramp', 0.4, 1]]);
assert.equal(engine.currentBpm, 60);
await engine.render(project, {fromBeat: 2, toBeat: 4, tail: 0, onlyTrackId: muted.id, sampleRate: 1000});
assert.equal(notes.length, 2, 'mute still applies to stems');
await engine.render(project, {fromBeat: 2, toBeat: 4, tail: 0, onlyTrackId: other.id, sampleRate: 1000});
assert.deepEqual(notes.at(-1), ['not soloed', 65, 1, 0], 'other tracks’ solo settings do not affect this stem');

// onlyTrackId stems must retain the downstream effect chain while
// limiting note scheduling to the requested source track.
const stemProject = Model.createProject({bpm: 60, bars: 2});
const stemSource = Model.addTrack(stemProject, {name: 'stem source'});
const stemFx = Model.addTrack(stemProject, {name: 'stem fx', type: 'effect'});
const stemOtherFx = Model.addTrack(stemProject, {name: 'stem other fx', type: 'effect'});
stemSource.routeTo = stemFx.id;
stemSource.sends = [{targetId: stemOtherFx.id, amount: 0.2, on: false}];
stemSource.notes = [Model.makeNote(60, 0, 1, 0.8)];
stemSource.fx = [];
stemFx.fx = [];
const stemTracks = Engine.renderTracks(stemProject, stemSource.id);
assert.deepEqual(Array.from(stemTracks, track => track.id), [stemSource.id, stemFx.id]);
const stemNotes = [];
const savedVoice = engine.voice;
engine.voice = (track, note) => stemNotes.push(track.id);
await engine.render(stemProject, {fromBeat: 0, toBeat: 1, tail: 0, onlyTrackId: stemSource.id, sampleRate: 1000});
engine.voice = savedVoice;
assert.deepEqual(stemNotes, [stemSource.id], 'onlyTrackId stem keeps effect buses but only schedules the source');

// A stem routed through an effect bus must still produce non-silent PCM when
// other sends are disabled.
const makeParam = () => ({value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, setTargetAtTime() {}, cancelScheduledValues() {}});
const makeNode = () => {
    const target = {connected: [], connect(node) { this.connected.push(node); return node; }, disconnect() { this.connected = []; }};
    return new Proxy(target, {
        get(obj, prop) { if (prop in obj) return obj[prop]; return obj[prop] = makeParam(); },
        set(obj, prop, value) { obj[prop] = value; return true; }
    });
};
window.OfflineAudioContext = class {
    constructor(channels, frames, sampleRate) {
        this.frames = frames;
        this.sampleRate = sampleRate;
        this.destination = makeNode();
        this.started = [];
    }
    createBuffer(channels, length, sampleRate) {
        return {numberOfChannels: channels, length, sampleRate, duration: length / sampleRate, getChannelData: () => new Float32Array(length)};
    }
    createBufferSource() {
        const node = makeNode();
        node.start = () => this.started.push(node);
        node.stop = () => {};
        return node;
    }
    createGain() { return makeNode(); }
    createAnalyser() { return makeNode(); }
    createBiquadFilter() { return makeNode(); }
    createStereoPanner() { return makeNode(); }
    createDynamicsCompressor() { return makeNode(); }
    createConvolver() { return makeNode(); }
    startRendering() {
        const seen = new Set();
        const stack = this.started.slice();
        let found = false;
        while (stack.length) {
            const node = stack.pop();
            if (seen.has(node)) continue;
            seen.add(node);
            if (node === this.destination) { found = true; break; }
            (node.connected || []).forEach(next => stack.push(next));
        }
        const data = new Float32Array(this.frames);
        data[0] = found ? 1 : 0;
        return Promise.resolve({numberOfChannels: 2, length: this.frames, sampleRate: this.sampleRate, getChannelData: () => data});
    }
};
const pcmProject = Model.createProject({bpm: 60, bars: 2});
const pcmSource = Model.addTrack(pcmProject, {name: 'pcm source', type: 'audio'});
const pcmEffect = Model.addTrack(pcmProject, {name: 'pcm effect', type: 'effect'});
const pcmOff = Model.addTrack(pcmProject, {name: 'pcm off', type: 'effect'});
pcmSource.routeTo = pcmEffect.id;
pcmSource.sends = [{targetId: pcmOff.id, amount: 0.2, on: false}];
pcmSource.audio = [{sampleId: 'pcm sample', start: 0, dur: 1, gain: 1}];
pcmSource.fx = [];
pcmEffect.fx = [];
pcmOff.fx = [];
engine.buffers.set('pcm sample', {duration: 1, numberOfChannels: 1, length: 1000, sampleRate: 1000, getChannelData: () => new Float32Array(1000)});
engine.currentBpm = 60;
const pcm = await engine.render(pcmProject, {fromBeat: 0, toBeat: 1, tail: 0, onlyTrackId: pcmSource.id, sampleRate: 1000});
assert.ok(pcm.getChannelData(0)[0] > 0, 'onlyTrackId stem keeps its downstream effect chain and is not silent');
assert.deepEqual(Array.from(Engine.renderTracks(pcmProject, pcmSource.id), track => track.id), [pcmSource.id, pcmEffect.id], 'disabled sends do not join the stem chain');

// Writer/reader round trip, plus bounded failures on truncated files and records.
const bytes = Uint8Array.from(Midi.write(project));
assert.ok(Midi.parse(bytes).tracks.length > 0);
assert.throws(() => Midi.parse(bytes.subarray(0, 10)), /MIDI/);
assert.throws(() => Midi.parse(bytes.subarray(0, bytes.length - 1)), /MIDI/);
assert.throws(() => Midi.parse(Uint8Array.from([...bytes, 0])), /MIDI/);
window.close();
console.log('Gandi3 Music Editor Plus engine regressions passed');
