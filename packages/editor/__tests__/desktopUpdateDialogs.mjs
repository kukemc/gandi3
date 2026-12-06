import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import test from 'node:test';
import {JSDOM} from 'jsdom';
import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const load = (path, stubs = {}) => {
    const source = readFileSync(new URL(path, import.meta.url), 'utf8');
    const {outputText} = ts.transpileModule(source, {
        compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true}
    });
    const module = {exports: {}};
    new Function('require', 'module', 'exports', outputText)(
        name => Object.hasOwn(stubs, name) ? stubs[name] : require(name), module, module.exports
    );
    return module.exports;
};
const shared = load('../src/client/desktopUpdate.tsx');
const view = (version, forced = false) => ({
    currentVersion: '1.0.0', phase: version ? 'available' : 'idle',
    latest: version ? {version, forced} : null
});

const withDialog = async (surface, check) => {
    const dom = new JSDOM('<main></main>');
    Object.assign(globalThis, {window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true});
    const root = createRoot(document.querySelector('main'));
    let state = view('1.2.0');
    let reply;
    const listeners = new Set();
    const available = new Set();
    const bridge = {
        getState: async () => state,
        onState: callback => {listeners.add(callback); return () => listeners.delete(callback);},
        onAvailable: callback => {available.add(callback); return () => available.delete(callback);},
        skip: version => new Promise((resolve, reject) => {reply = {version, resolve, reject};})
    };
    const errors = [];
    const onError = message => errors.push(message);
    const dialog = () => document.querySelector('[role="alertdialog"]');
    const notify = snapshot => available.forEach(callback => callback(snapshot));
    const push = snapshot => {
        state = snapshot;
        listeners.forEach(callback => callback(state));
    };
    const Component = surface === 'launcher' ? load('../../desktop/src/launcher/LauncherUpdate.tsx', {
        '@/client/desktopUpdate': shared, '../updateBridge': {createDesktopUpdate: () => bridge},
        '@tauri-apps/plugin-opener': {}
    }).default : load('../src/ui/DesktopUpdateDialog.tsx', {
        '@/client/desktopUpdate': shared, '@/client/mode': {clientBridge: () => ({desktopUpdate: bridge})},
        '@/ui/SettingsControls': {}, '@/ui/toast': {toast: {error: onError}}, './desktop-update.css': {},
        '@/i18n': {t: key => key}
    }).DesktopUpdatePrompt;
    try {
        await act(async () => root.render(React.createElement(Component, {onNotice: onError})));
        await act(async () => notify(state));
        assert.ok(dialog());
        await check({
            dialog, errors, push, notify,
            skip: () => dialog().querySelector('.update-skip, .desktop-update-skip').click(),
            reply: () => reply
        });
    } finally {
        await act(async () => root.unmount());
        dom.window.close();
        for (const name of ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT']) delete globalThis[name];
    }
};

for (const surface of ['launcher', 'editor']) {
    test(`${surface}: a delayed skip reply cannot close a newer forced-update dialog`, () => withDialog(surface, async h => {
        await act(async () => h.skip());
        assert.equal(h.reply().version, '1.2.0');
        await act(async () => h.push(view(null)));
        assert.equal(h.dialog(), null);
        const forced = view('1.2.0', true);
        await act(async () => {h.push(forced); h.notify(forced);});
        const forcedDialog = h.dialog();
        assert.ok(forcedDialog);
        assert.equal(forcedDialog.querySelector('.update-skip, .desktop-update-skip'), null);
        await act(async () => h.reply().resolve());
        assert.equal(h.dialog(), forcedDialog);
        assert.deepEqual(h.errors, []);
    }));

    test(`${surface}: failed skip reports the error without closing the dialog`, () => withDialog(surface, async h => {
        await act(async () => h.skip());
        const existing = h.dialog();
        await act(async () => h.reply().reject('skip rejected'));
        assert.equal(h.dialog(), existing);
        assert.deepEqual(h.errors, ['skip rejected']);
    }));
}

test('launcher: clearing shared state in another window does not reopen a later update without notification',
    () => withDialog('launcher', async h => {
        await act(async () => h.push(view(null)));
        assert.equal(h.dialog(), null);
        await act(async () => h.push(view('1.3.0')));
        assert.equal(h.dialog(), null);
    }));
