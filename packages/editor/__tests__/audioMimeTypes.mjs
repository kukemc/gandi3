import assert from 'node:assert/strict';
import {File} from 'node:buffer';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';

const src = fileURLToPath(new URL('../src', import.meta.url));
const stubs = new Map([
    ['scratch-svg-renderer', 'export const sanitizeSvg = value => value;'],
    ['./engine', 'export const engine = {};'],
    ['@/ui/askChoice', 'export const askChoice = async () => null;'],
    ['@/i18n', 'export const t = value => value;'],
    ['./mediaCostume', `export const gifInfo = () => null;
        export const mimeOfMedia = () => '';
        export const videoSizeOf = async () => null;
        export const VIDEO_COSTUME_MIME = {mp4: 'video/mp4', webm: 'video/webm'};`],
    ['@/sound2/io/wav', 'export const encodeWav = () => new Uint8Array();']
]);
const {outputFiles} = await build({
    entryPoints: [`${src}/vm/upload.ts`],
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
    logLevel: 'silent',
    plugins: [{
        name: 'upload-stubs',
        setup(plugin) {
            plugin.onResolve({filter: /.*/}, args => {
                const key = args.path === '@/sound2/io/wav' ? args.path :
                    args.path === '@/ui/askChoice' ? args.path :
                    args.path === '@/i18n' ? args.path :
                    args.path === './engine' ? args.path :
                    args.path === './mediaCostume' ? args.path :
                    args.path === 'scratch-svg-renderer' ? args.path : null;
                return key ? {path: key, namespace: 'upload-stub'} : undefined;
            });
            plugin.onLoad({filter: /.*/, namespace: 'upload-stub'}, args => ({contents: stubs.get(args.path), loader: 'js'}));
        }
    }]
});
const module = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);
const makeFile = (name, type) => new File([new Uint8Array([1, 2, 3])], name, {type});

assert.equal(module.isSoundType('audio/webm;codecs=opus'), true);
assert.equal(module.isSoundType('AUDIO/OGG; CODECS=opus'), true);
assert.equal(module.isSoundType('audio/mpeg; codecs=mp3'), true);
assert.equal(module.isSoundType('video/webm;codecs=vp9'), false);
assert.equal(module.isSoundFile(makeFile('recording', 'audio/webm;codecs=opus')), true);
assert.equal(module.isSoundFile(makeFile('recording', 'audio/ogg; codecs=opus')), true);
assert.equal(module.isSoundFile(makeFile('clip.webm', 'video/webm')), false);
assert.equal(module.isVideoCostumeType('VIDEO/WEBM; codecs=vp9'), true);
assert.equal(module.isGifFile(makeFile('image.bin', 'IMAGE/GIF; charset=binary')), true);
