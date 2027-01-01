import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';

const result = await build({
    entryPoints: [fileURLToPath(new URL('../client/api.ts', import.meta.url))],
    platform: 'node', format: 'cjs', bundle: true, write: false,
    define: {'import.meta.env': '{"DEV":true}'},
    plugins: [{name: 'host', setup (b) {
        b.onResolve({filter: /^@\/(client\/mode|i18n)$/}, ({path}) => ({path, namespace: 'test'}));
        b.onLoad({filter: /.*/, namespace: 'test'}, () => ({
            contents: 'export const clientBridge = () => window.host; export const t = message => message;'
        }));
    }}]
});
const location = {href: 'https://example.org/editor', search: '?collab=https://other.example'};
const storage = new Proxy({}, {get () { throw new Error('host login must not use browser storage'); }});
const host = {collabUrl: 'https://server.example/gandi3', collaboration: {}};
const mod = {};
let respond;
const fetch = (url, options) => new Promise(resolve => {
    assert.equal(url, host.collabUrl + '/api/me');
    assert.equal(options.headers.authorization, 'Bearer first');
    respond = resolve;
});
new Function('module', 'window', 'sessionStorage', 'location', 'fetch', result.outputFiles[0].text)(
    mod, {host, addEventListener () {}, localStorage: storage}, storage, location, fetch
);
const {adoptSession, api, collabBase, currentProfile, signedIn, signOut} = mod.exports;
assert.equal(collabBase(), host.collabUrl);
assert.equal(signedIn(), false);
const login = uid => adoptSession({token: uid, profile: {uid, name: uid, avatar: ''}});
login('first');
const stale = api.me();
signOut();
login('second');
respond(new Response(null, {status: 401}));
await assert.rejects(stale, error => error.status === 401);
assert.equal(currentProfile().uid, 'second');
signOut();
assert.equal(signedIn(), false);
console.log('host: session isolation and late responses passed');
