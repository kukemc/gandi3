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
muted.automation = other.automation = [{target: 'vol', points: [{beat: 2, value: 0}, {beat: 3, value: 1}]}];
assert.deepEqual(Array.from(Engine.renderTracks(project), track => track.name), ['lead']);
await engine.render(project, {fromBeat: 2, toBeat: 4, tail: 0, sampleRate: 8000});
assert.deepEqual(contextLengths, [8000]);
assert.deepEqual(sourceStarts, [[0, 0.75, 1]]);
assert.deepEqual(notes, [['lead', 60, 1, 0], ['lead', 62, 1, 0.5]]);
assert.deepEqual(automation, [['set', 0.2, 0], ['ramp', 0.4, 1]]);
assert.equal(engine.currentBpm, 60);
await engine.render(project, {fromBeat: 2, toBeat: 4, tail: 0, onlyTrackId: muted.id, sampleRate: 8000});
assert.equal(notes.length, 2, 'mute still applies to stems');
await engine.render(project, {fromBeat: 2, toBeat: 4, tail: 0, onlyTrackId: other.id, sampleRate: 8000});
assert.deepEqual(notes.at(-1), ['not soloed', 65, 1, 0], 'other tracks’ solo settings do not affect this stem');

automation.length = 0;
lead.automation[0].clips = [{start: 2, end: 3}];
lead.automation[0].def = 0.6;
await engine.render(project, {fromBeat: 1, toBeat: 4, tail: 0, sampleRate: 8000});
assert.deepEqual(automation.map(([kind, value, time]) => [kind, Number(value.toFixed(6)), time]),
    [['set', 0.6, 0], ['set', 0.2, 0.5], ['ramp', 0.3, 1], ['set', 0.6, 1]]);

// A legacy send cycle must leave unrelated routes and valid direct outputs in place.
const routes = Model.createProject();
const source = Model.addTrack(routes, {name: 'source'});
const a = Model.addTrack(routes, {name: 'A', type: 'effect'});
const b = Model.addTrack(routes, {name: 'B', type: 'effect'});
const c = Model.addTrack(routes, {name: 'C', type: 'effect'});
assert.equal(Model.connectTrack(routes, source.id, c.id), true);
assert.equal(Model.connectTrack(routes, a.id, b.id), true);
assert.equal(Model.canRouteTo(routes, b.id, a.id), false);
b.sends = [{targetId: a.id, amount: 0.2, on: true}];
let plan = Model.routePlan(routes);
assert.equal(plan.routes.get(source.id).direct, c.id);
assert.equal(plan.routes.get(a.id).direct, b.id);
assert.equal(plan.routes.get(b.id).sends.length, 0);
assert.equal(plan.errors.length, 1);
b.sends[0].on = false;
assert.equal(Model.routeErrors(routes).length, 0);
b.sends[0].on = true;
a.routeTo = 'master';
assert.equal(Model.routePlan(routes).routes.get(b.id).sends.length, 1);
assert.equal(Model.connectTrack(routes, a.id, b.id), false);

// Writer/reader round trip, plus bounded failures on truncated files and records.
const bytes = Uint8Array.from(Midi.write(project));
assert.ok(Midi.parse(bytes).tracks.length > 0);
assert.throws(() => Midi.parse(bytes.subarray(0, 10)), /MIDI/);
assert.throws(() => Midi.parse(bytes.subarray(0, bytes.length - 1)), /MIDI/);
assert.throws(() => Midi.parse(Uint8Array.from([...bytes, 0])), /MIDI/);
window.close();
console.log('Gandi3 Music Editor Plus engine regressions passed');
