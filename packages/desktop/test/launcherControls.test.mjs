import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {transform} from 'esbuild';

const load = async path => {
    const src = await readFile(new URL(path, import.meta.url), 'utf8');
    const {code} = await transform(src, {loader: 'ts', format: 'esm'});
    return import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
};

test('browser menu suppressed everywhere in capture phase without consuming editor events', async () => {
    const {suppressBrowserMenu, installBrowserMenuSuppression} = await load('../src/contextMenu.ts');
    let blocked = 0;
    let stopped = 0;
    for (const target of [{}, {isContentEditable: true}, {closest: () => ({})}]) {
        suppressBrowserMenu({
            target,
            preventDefault: () => blocked++,
            stopPropagation: () => stopped++
        });
    }
    assert.equal(blocked, 3);
    assert.equal(stopped, 0, 'editor contextmenu handlers still receive the event');

    const listeners = [];
    globalThis.window = {addEventListener: (type, fn, capture) => listeners.push({type, fn, capture})};
    try {
        installBrowserMenuSuppression();
        installBrowserMenuSuppression();
        assert.equal(listeners.length, 1);
        assert.equal(listeners[0].type, 'contextmenu');
        assert.equal(listeners[0].capture, true);
    } finally {
        delete globalThis.window;
    }
});

test('cover export crops centrally, limits size and releases decoded pixels', async t => {
    const {encodeCover} = await load('../src/launcher/projectCover.ts');
    let crop;
    const image = {width: 1600, height: 1600, close: t.mock.fn()};
    const canvas = {
        getContext: () => ({drawImage: (...args) => { crop = args.slice(1); }}),
        toDataURL: type => type
    };
    t.after(() => {
        delete globalThis.document;
        delete globalThis.createImageBitmap;
    });
    globalThis.createImageBitmap = async () => image;
    globalThis.document = {createElement: () => canvas};
    assert.equal(await encodeCover({}), 'image/png');
    assert.deepEqual(crop, [0, 300, 1600, 1000, 0, 0, 640, 400]);
    canvas.getContext = () => null;
    await assert.rejects(encodeCover({}));
    assert.equal(image.close.mock.callCount(), 2);
});
