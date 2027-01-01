// GANDI-915: a parked workspace misses SCRIPT_GLOW_OFF, so restoring it must resync stack glow.
import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const built = await build({
    entryPoints: [path.join(root, 'src/blocks/syncStackGlow.ts')],
    bundle: true, platform: 'node', format: 'esm', write: false, logLevel: 'silent'
});
const {syncStackGlow, glowingScriptsOf} = await import('data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].text).toString('base64'));

const target = (id, parents) => ({
    id,
    blocks: {
        _blocks: Object.fromEntries(Object.entries(parents).map(([bid, parent]) => [bid, {id: bid, parent}])),
        getTopLevelScript (bid) {
            let block = this._blocks[bid];
            if (!block) return null;
            while (block.parent !== null) {
                block = this._blocks[block.parent];
                if (!block) return null;
            }
            return block.id;
        }
    }
});

const block = (id, glowing) => ({
    id,
    isGlowingStack_: glowing,
    svg: {filter: glowing},
    getSvgRoot () { return this.svg; },
    setGlowStack (on) { this.isGlowingStack_ = on; this.svg.filter = on; }
});

const workspace = blocks => ({getTopBlocks: () => blocks});

test('switching back after stop clears glow left on a parked workspace', () => {
    const sprite = target('dave', {hat: null, body: 'hat', other: null});
    const hat = block('hat', true);
    const other = block('other', false);
    // Stopped: no threads left.
    const runtime = {threads: []};
    assert.equal(syncStackGlow(workspace([hat, other]), runtime, sprite), 1);
    assert.equal(hat.isGlowingStack_, false);
    assert.equal(hat.svg.filter, false);
    assert.equal(other.isGlowingStack_, false);
});

test('a script still running keeps or regains its glow when the workspace comes back', () => {
    const sprite = target('dave', {hat: null, body: 'hat', idle: null});
    const hat = block('hat', true);
    const idle = block('idle', true);
    const fresh = block('hat', false);
    const runtime = {threads: [
        {target: sprite, blockGlowInFrame: 'body', requestScriptGlowInFrame: true, stackClick: false},
        {target: sprite, blockGlowInFrame: 'idle', requestScriptGlowInFrame: false, stackClick: false}
    ]};
    syncStackGlow(workspace([hat, idle]), runtime, sprite);
    assert.equal(hat.isGlowingStack_, true);
    assert.equal(idle.isGlowingStack_, false);
    syncStackGlow(workspace([fresh]), runtime, sprite);
    assert.equal(fresh.isGlowingStack_, true);
});

test('clicked stacks glow, and other sprites\' threads do not', () => {
    const sprite = target('dave', {clicked: null});
    const tile = target('tile', {clicked: null});
    const runtime = {threads: [
        {target: sprite, blockGlowInFrame: 'clicked', requestScriptGlowInFrame: false, stackClick: true},
        {target: tile, blockGlowInFrame: 'clicked', requestScriptGlowInFrame: true, stackClick: false}
    ]};
    assert.deepEqual([...glowingScriptsOf(runtime, sprite)], ['clicked']);
    const onlyTile = {threads: [runtime.threads[1]]};
    assert.deepEqual([...glowingScriptsOf(onlyTile, sprite)], []);
});
