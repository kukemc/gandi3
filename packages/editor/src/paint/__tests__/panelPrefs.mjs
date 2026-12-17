import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {transform} from 'esbuild';

const key = 'paint2.sidePanels';
const source = await readFile(new URL('../panelPrefs.ts', import.meta.url), 'utf8');
const {code} = await transform(source, {loader: 'ts', format: 'esm'});
const moduleUrl = `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
let loads = 0;

const load = () => import(`${moduleUrl}#${loads++}`);

const storage = (context, saved = null) => {
    const previous = globalThis.window;
    globalThis.window = {localStorage: {
        getItem(name) {
            assert.equal(name, key);
            return saved;
        },
        setItem(name, value) {
            assert.equal(name, key);
            saved = value;
        }
    }};
    context.after(() => {
        if (previous === undefined) delete globalThis.window;
        else globalThis.window = previous;
    });
};

test('old automatic expansion is not a pin and other side panels are restored', async context => {
    storage(context, '{"layers":true,"props":true,"frames":true}');
    const {sidePanels} = await load();
    assert.deepEqual(sidePanels(), {layers: true, propsPinned: false, frames: true});
});

test('pinning and unpinning survive reload and unsubscribe removes the listener', async context => {
    storage(context);
    const {onSidePanelsChanged, setSidePanel, sidePanels} = await load();
    const initial = sidePanels();
    assert.equal(initial.propsPinned, false);
    let updates = 0;
    const unsubscribe = onSidePanelsChanged(() => updates++);
    setSidePanel('propsPinned', false);
    assert.equal(sidePanels(), initial);
    setSidePanel('propsPinned', true);
    const pinned = await load();
    assert.equal(pinned.sidePanels().propsPinned, true);
    assert.equal(updates, 1);

    unsubscribe();
    setSidePanel('propsPinned', false);
    const unpinned = await load();
    assert.equal(unpinned.sidePanels().propsPinned, false);
    assert.equal(updates, 1);
});

test('an already open editor can change other panels without overwriting the pin', async context => {
    storage(context);
    const first = await load();
    const second = await load();
    first.setSidePanel('propsPinned', true);
    second.setSidePanel('layers', true);
    assert.deepEqual((await load()).sidePanels(), {layers: true, propsPinned: true, frames: false});

    first.setSidePanel('propsPinned', false);
    second.setSidePanel('frames', true);
    assert.deepEqual((await load()).sidePanels(), {layers: true, propsPinned: false, frames: true});
});
