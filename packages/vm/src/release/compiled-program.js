/**
 * @fileoverview Precompiled release: a project that runs without its block graph.
 *
 * `exportProgram` compiles every script of every original target once and keeps the generated JavaScript
 * source (see compile.js, `sources`). A host writes that program into the project file and empties the
 * targets' blocks. `installProgram` evaluates the sources back into factories and registers them with the
 * targets, so events find their scripts and threads instantiate them without ever reading a block.
 *
 * What the program carries, besides the sources, is what the compiler used to read off the block graph:
 *  - for each script: the hat's opcode and fields (event matching) and the names of its broadcast
 *    parameters (bindBroadcastParams used to read them from the blocks);
 *  - which variables live in unboxed number slots (numeric-variables.js analysed the blocks for this).
 *
 * Nothing is silently downgraded: a script that cannot be compiled fails the export with every reason
 * listed. A program is bound to the VM revision that wrote it (`vmRevision`), because the sources call
 * runtime helpers by name.
 *
 * TRUST. A program is JavaScript source inside a project file, and anybody can write such a file by hand. Loading one
 * runs that source, so the VM never loads a program on its own say-so: `vmRevision` and the structure check only tell
 * VM builds and malformed files apart, they are not credentials (the revision is printed in every release, copying it
 * costs nothing). A host opts in by setting `runtime.trustCompiledPrograms` to a function that is shown the program
 * and answers `true` for one it vouches for (a signature check, or `trustDigest(digest)` for a page built around one
 * exact program, see program-digest.js). Without that function, or with any answer but the boolean `true`, loading is
 * refused before anything is read or evaluated.
 */

const log = require('../util/log');
const Cast = require('../util/cast');
const compile = require('../compiler/compile');
const jsexecute = require('../compiler/jsexecute');
const NumericVariables = require('../compiler/numeric-variables');
const {programDigest, trustDigest} = require('./program-digest');
const Thread = require('../engine/thread');
const {broadcastArgCount, broadcastParamName} = require('../util/extensible-blocks');
const monitoredKeys = require('../util/monitored-keys');
const {getExtensionIdForOpcode} = require('../serialization/sb3');

const ABI = 'gandi-compiled-program-3';

/**
 * 53-bit string hash (cyrb53). Not for security: it only tells two VM builds apart.
 * @param {string} text Text to hash.
 * @returns {string} 14 hex digits.
 */
const hashText = text => {
    let h1 = 0xdeadbeef;
    let h2 = 0x41c6ce57;
    for (let i = 0; i < text.length; i++) {
        const ch = text.charCodeAt(i);
        h1 = Math.imul(h1 ^ ch, 2654435761);
        h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
};

let cachedFingerprint = null;

/**
 * What the generated code can call: the compiler's runtime helpers, by name. A program written against one set of
 * helpers does not run against another, so two VM builds are told apart by this text, whatever they are called.
 * @returns {string} Fingerprint of this build's compiled-code runtime.
 */
const runtimeFingerprint = () => {
    if (cachedFingerprint === null) cachedFingerprint = `rt-${hashText(jsexecute.runtimeSourceText())}`;
    return cachedFingerprint;
};

/**
 * The identity a program is bound to. A host that knows better (the player's manifest records the exact
 * source commit) may set `runtime.vmRevision`; otherwise it is the runtime fingerprint, which needs no help.
 * @param {object} runtime The runtime.
 * @returns {string} The VM revision.
 */
const revisionOf = runtime => (typeof runtime.vmRevision === 'string' && runtime.vmRevision) || runtimeFingerprint();
const KNOWN_ABIS = new Set([ABI]);

/**
 * Opcodes whose scripts read the block graph or the interpreter's stack while they run. A script that
 * contains one cannot be released without its blocks.
 */
const NEEDS_BLOCK_GRAPH = /^(lpp_|advancedControls_(breakLoop|continueLoop|letSpriteDo|createStackFrame|popStackFrame|popStackFrameWithReturn)$)/;

/**
 * Scene blocks that unload a scene. An unloaded scene is rebuilt from a snapshot of its targets, and a released
 * project's snapshot holds no scripts to rebuild it from, so a project that can do this is refused at export.
 */
const UNLOADS_SCENES = /^gandiScene_(unloadScene|unloadScenes|unloadIdleScenes)$/;

/**
 * Codes a host can switch on (the messages are for people and may change):
 *  E_NOT_TRUSTED       the host did not vouch for this program (see TRUST above)
 *  E_VM_MISMATCH       the program was made by another VM build (vmRevision differs)
 *  E_BAD_PROGRAM       the program has the wrong shape, or does not fit the loaded project
 *  E_EXPORT            a script could not be compiled, so nothing was exported
 */
class CompiledProgramError extends Error {
    constructor (message, details, code = 'E_BAD_PROGRAM') {
        super(message);
        this.name = 'CompiledProgramError';
        this.code = code;
        this.details = details || null;
    }
}

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// ABI 3 的可选字段。旧包仍按原来的配置注释 / 宿主默认值播放。
// 只收集影响播放的设置，避免把编辑器的配置注释、扩展私有对象带进发布包。
const playbackOf = runtime => {
    const {framerate, turbo, interpolation, enhancedBlocks, rendererPreference, hq, width, height,
        interpolationFolders, runtimeOptions} = runtime._generateAllProjectOptions();
    const {maxClones, fencing, hatsConcurrency} = runtimeOptions;
    return {
        framerate, turbo, interpolation, enhancedBlocks, rendererPreference, hq, width, height,
        interpolationFolders: {...interpolationFolders},
        runtimeOptions: {
            maxClones: maxClones === Infinity ? 'unlimited' : maxClones,
            fencing,
            hatsConcurrency
        }
    };
};

const validPlayback = playback => {
    if (!isRecord(playback) || !isRecord(playback.runtimeOptions) ||
        !isRecord(playback.interpolationFolders)) return false;
    const {framerate, width, height, interpolationFolders, runtimeOptions} = playback;
    const {maxClones, fencing, hatsConcurrency} = runtimeOptions;
    return Number.isFinite(framerate) && framerate >= 0 && framerate <= 250 &&
        Number.isInteger(width) && width > 0 && Number.isInteger(height) && height > 0 &&
        [playback.turbo, playback.interpolation, playback.enhancedBlocks, playback.hq, fencing]
            .every(value => typeof value === 'boolean') &&
        (maxClones === 'unlimited' || (Number.isFinite(maxClones) && maxClones >= 0)) &&
        (Number.isFinite(hatsConcurrency) || typeof hatsConcurrency === 'boolean') &&
        Object.values(interpolationFolders).every(mode => ['auto', 'on', 'off'].includes(mode));
};

/**
 * Refuse a program the host has not vouched for. Called before anything of the program is read or evaluated.
 * @param {object} runtime The runtime that would run it.
 * @param {*} program The program, exactly as found in the project file.
 * @throws {CompiledProgramError} unless the host's `trustCompiledPrograms` answered the boolean `true`.
 */
const assertTrusted = (runtime, program) => {
    const policy = runtime && runtime.trustCompiledPrograms;
    if (typeof policy !== 'function') {
        throw new CompiledProgramError(
            'This project is a compiled release and this player does not trust compiled releases. ' +
            'A host has to opt in (runtime.trustCompiledPrograms) before such a project is loaded, because it carries code.',
            null, 'E_NOT_TRUSTED');
    }
    let answer;
    try {
        answer = policy(program);
    } catch (error) {
        answer = false;
    }
    // Strictly the boolean true: a Promise, a string, 1 or {} must not read as "yes".
    if (answer !== true) {
        throw new CompiledProgramError('This compiled release is not trusted by this host, so it was not loaded.', null, 'E_NOT_TRUSTED');
    }
};

/**
 * The scripts of one original target: top blocks whose compiled form can start by itself (hats), plus
 * any other top block, which nothing starts but which is still kept so the target loads unchanged.
 * @param {object} target An original target.
 * @returns {string[]} Top block ids.
 */
const scriptIdsOf = target => target.blocks.getScripts();

/**
 * Fields of a hat as startHats compares them (uppercased strings), the same data RuntimeScriptCache holds.
 * @param {object} target The target.
 * @param {string} blockId The hat's id.
 * @returns {object} Field name -> {value}.
 */
const hatFieldsOf = (target, blockId) => {
    const BlocksRuntimeCache = require('../engine/blocks-runtime-cache');
    const block = target.blocks.getBlock(blockId);
    const RuntimeScriptCache = BlocksRuntimeCache._RuntimeScriptCache;
    const fields = new RuntimeScriptCache(target.blocks, blockId).fieldsOfInputs;
    // Stored plain, uppercased exactly as startHats expects.
    const plain = {};
    for (const key of Object.keys(fields)) plain[key] = {value: fields[key].value};
    return {opcode: block.opcode, fields: plain};
};

/**
 * What the hat's menu inputs were set to, by input name: {NAME: {value: 'Water'}}.
 * startHats only matches on the hat's own fields (hatFieldsOf); an extension that wants to know which menu choice a hat
 * was given, ahead of any event (physics' "when I [enter] [liquid]" asks which liquids to watch), used to read the
 * shadow menu block in the input from the block graph. A released project has no graph, so the program says it.
 * Only a plain shadow menu / constant counts, exactly as the graph readers treat it; anything else (a reporter plugged
 * in) is recorded as null, which those readers also take to mean "any".
 * @param {object} target The target.
 * @param {string} blockId The hat's id.
 * @returns {object} Input name -> {value} or null.
 */
const hatInputsOf = (target, blockId) => {
    const hat = target.blocks.getBlock(blockId);
    const result = {};
    const inputs = (hat && hat.inputs) || {};
    for (const name of Object.keys(inputs)) {
        const input = inputs[name];
        const child = input && target.blocks.getBlock(input.block);
        const fields = child ? Object.keys(child.fields || {}) : [];
        const isShadow = Boolean(child) && input.block === input.shadow && child.shadow === true;
        result[name] = isShadow && fields.length === 1 && child.fields[fields[0]] && typeof child.fields[fields[0]].value === 'string' ?
            {value: child.fields[fields[0]].value} : null;
    }
    return result;
};

/**
 * Names of the parameters a broadcast hat binds, in order (empty when it has none).
 * @param {object} target The target.
 * @param {string} blockId The hat's id.
 * @returns {string[]} Parameter names.
 */
const broadcastParamsOf = (target, blockId) => {
    const hat = target.blocks.getBlock(blockId);
    const count = hat ? broadcastArgCount(hat.mutation) : 0;
    const names = [];
    for (let i = 1; i <= count; i++) {
        const input = hat.inputs[broadcastParamName(i)];
        const oval = input && target.blocks.getBlock(input.block);
        const field = oval && oval.fields && oval.fields.VALUE;
        names.push(field ? field.value : null);
    }
    return names;
};

/**
 * Find blocks in a script that need the block graph while running.
 * @param {object} target The target.
 * @param {string} topBlockId The script's top block.
 * @returns {string[]} Offending opcodes.
 */
const graphDependentOpcodes = (target, topBlockId) => {
    const found = new Set();
    const unloads = [];
    const seen = new Set();
    const visit = id => {
        if (!id || seen.has(id)) return;
        seen.add(id);
        const block = target.blocks.getBlock(id);
        if (!block) return;
        if (NEEDS_BLOCK_GRAPH.test(block.opcode)) found.add(block.opcode);
        if (UNLOADS_SCENES.test(block.opcode)) unloads.push(block.opcode);
        visit(block.next);
        for (const name of Object.keys(block.inputs || {})) {
            const input = block.inputs[name];
            if (input) {
                visit(input.block);
                if (input.shadow !== input.block) visit(input.shadow);
            }
        }
    };
    visit(topBlockId);
    return {graph: [...found], unloads};
};

/**
 * Compile a project into a program.
 * @param {object} runtime The runtime of a fully loaded, editable project.
 * @param {object} [options] Compiler options to compile with.
 * @returns {object} The program (plain, JSON-serialisable).
 * @throws {CompiledProgramError} when some script cannot be compiled.
 */
const exportProgram = (runtime, options = {}) => {
    if (runtime._compiledProgramInstalled) {
        throw new CompiledProgramError('This project is already a compiled release; it has no blocks to compile.');
    }
    const scenes = runtime.scenes;
    const savedOptions = runtime.compilerOptions;
    const errors = [];
    const targets = [];
    try {
        runtime.setCompilerOptions(Object.assign({}, options, {enabled: true}));
        // Cached results carry no source text; start from an empty cache.
        runtime.resetAllCaches();
        NumericVariables.ensure(runtime);

        const originals = (scenes ? scenes.allOriginalTargets() : runtime.targets.filter(t => t.isOriginal));
        for (const target of originals) {
            const where = target.isStage ? 'Stage' : target.getName();
            const sceneName = scenes && scenes.sceneOf(target) ? scenes.sceneOf(target).name : null;
            const label = sceneName && scenes.list().length > 1 ? `${where} (scene ${sceneName})` : where;
            const scripts = [];
            for (const id of scriptIdsOf(target)) {
                const topBlock = target.blocks.getBlock(id);
                if (!topBlock) continue;
                if (!runtime.getIsHat(topBlock.opcode)) {
                    // An extension block that is not a hat *here* usually means its extension did not load (a script URL
                    // that could not be fetched, say): the project would still load, and this script would simply
                    // vanish from the release. Say so instead of skipping it.
                    const extensionId = getExtensionIdForOpcode(topBlock.opcode);
                    if (extensionId && !runtime.extensionManager.isExtensionLoaded(extensionId)) {
                        errors.push(`${label}: ${topBlock.opcode} is a script of the extension "${extensionId}", which is not loaded, so the script cannot be compiled`);
                    }
                    // Anything else (a loose stack, a procedure definition) is never started by an event; the procedures a hat
                    // calls are compiled into that hat's own table.
                    continue;
                }
                const dependent = graphDependentOpcodes(target, id);
                if (dependent.graph.length) {
                    errors.push(`${label}: uses ${dependent.graph.join(', ')}, which needs the block graph`);
                    continue;
                }
                if (dependent.unloads.length) {
                    errors.push(`${label}: uses ${[...new Set(dependent.unloads)].join(', ')} — a released project cannot unload scenes (an unloaded scene is rebuilt from a snapshot that has no scripts)`);
                    continue;
                }
                const top = target.blocks.getBlock(id);
                if (!top) continue;
                const thread = new Thread(id);
                thread.target = target;
                thread.blockContainer = target.blocks;
                const sources = {};
                try {
                    compile(thread, sources);
                } catch (error) {
                    errors.push(`${label}: ${(error && error.message) || error}`);
                    continue;
                }
                const hat = hatFieldsOf(target, id);
                const result = {
                    id,
                    opcode: hat.opcode,
                    fields: hat.fields,
                    inputs: hatInputsOf(target, id),
                    broadcastParams: broadcastParamsOf(target, id),
                    startingFunction: sources.entry,
                    procedures: sources.procedures || {}
                };
                // Whether the hat itself has something to evaluate (edge-activated hats) is part of the compile
                // result; read it from the compiled script the cache now holds.
                const cached = target.blocks.getCachedCompileResult(id);
                result.executableHat = Boolean(cached && cached.success && cached.value.executableHat);
                scripts.push(result);
            }
            targets.push({
                id: target.id, name: target.getName(), isStage: Boolean(target.isStage),
                monitoredKeys: monitoredKeys([target]), scripts
            });
        }
    } finally {
        runtime.setCompilerOptions(savedOptions);
        runtime.resetAllCaches();
    }
    if (errors.length) {
        throw new CompiledProgramError(`Cannot precompile every script:\n${errors.join('\n')}`, errors, 'E_EXPORT');
    }
    const slotted = [];
    for (const target of (scenes ? scenes.allOriginalTargets() : runtime.targets.filter(t => t.isOriginal))) {
        for (const id of Object.keys(target.variables)) {
            if (NumericVariables.isSlotted(target.variables[id])) slotted.push(id);
        }
    }
    // The extensions the blocks used. A compiled release has no blocks to read them off when it is loaded, and
    // an extension that is not loaded has no hats and no block functions for the compiled code to call.
    const extensionIds = new Set();
    for (const target of (scenes ? scenes.allOriginalTargets() : runtime.targets.filter(t => t.isOriginal))) {
        const all = target.blocks._blocks;
        for (const id of Object.keys(all)) {
            const extensionId = getExtensionIdForOpcode(all[id].opcode);
            if (extensionId) extensionIds.add(extensionId);
        }
    }
    return {
        abi: ABI,
        vmRevision: revisionOf(runtime),
        playback: playbackOf(runtime),
        extensions: [...extensionIds].sort(),
        compilerOptions: Object.assign({}, runtime.compilerOptions, options, {enabled: true}),
        numericVariables: [...new Set(slotted)],
        targets
    };
};

/**
 * Can this VM run the compiled release in a project file? Reads three strings and evaluates nothing, so a host can
 * call it before it decides what to load. A release is bound to the VM build that wrote it (`vmRevision`, see
 * revisionOf), so a player that was updated since the release was made cannot run it: `compatible` is false and
 * `code` is E_VM_MISMATCH. What to do then is the host's policy (see docs/precompiled-release.md): keep the author's
 * original and recompile with the new player, or keep serving the old player for old releases.
 * @param {*} projectJSON A parsed project.json.
 * @param {object} runtime The runtime that would load it.
 * @returns {object} {isRelease} for an ordinary project; for a release also {abi, vmRevision, runningRevision,
 *   compatible, code}.
 */
const inspectRelease = (projectJSON, runtime) => {
    const program = projectJSON && typeof projectJSON === 'object' ? projectJSON.gandiCompiledProgram : null;
    if (!isRecord(program)) return {isRelease: false};
    const runningRevision = revisionOf(runtime);
    const abi = typeof program.abi === 'string' ? program.abi : null;
    const vmRevision = typeof program.vmRevision === 'string' ? program.vmRevision : null;
    let code = null;
    if (!KNOWN_ABIS.has(abi)) code = 'E_BAD_PROGRAM';
    else if (vmRevision !== runningRevision) code = 'E_VM_MISMATCH';
    return {isRelease: true, abi, vmRevision, runningRevision, compatible: code === null, code};
};

/**
 * Check a program's shape and that it belongs to this VM.
 * @param {*} program The program.
 * @param {object} runtime The runtime that will install it.
 * @throws {CompiledProgramError} when the program is not acceptable.
 */
const validateProgram = (program, runtime) => {
    if (!isRecord(program)) throw new CompiledProgramError('Compiled program is not an object.');
    if (!KNOWN_ABIS.has(program.abi)) throw new CompiledProgramError(`Unknown compiled program ABI: ${program.abi}`);
    if (program.vmRevision !== revisionOf(runtime)) {
        throw new CompiledProgramError(
            `Compiled program was made by another VM build (${program.vmRevision}, this is ${revisionOf(runtime)}).`,
            {made: program.vmRevision, running: revisionOf(runtime)}, 'E_VM_MISMATCH');
    }
    if (!Array.isArray(program.targets) || !Array.isArray(program.numericVariables) ||
        !Array.isArray(program.extensions) || program.extensions.some(id => typeof id !== 'string')) {
        throw new CompiledProgramError('Compiled program has the wrong structure.');
    }
    if (program.playback !== undefined && !validPlayback(program.playback)) {
        throw new CompiledProgramError('Compiled program has invalid playback settings.');
    }
    for (const target of program.targets) {
        if (!isRecord(target) || typeof target.id !== 'string' || typeof target.name !== 'string' || !Array.isArray(target.scripts)) {
            throw new CompiledProgramError('Compiled program has an invalid target.');
        }
        if (target.monitoredKeys !== undefined && (!Array.isArray(target.monitoredKeys) ||
            target.monitoredKeys.some(key => typeof key !== 'string' && !Number.isFinite(key)))) {
            throw new CompiledProgramError('Compiled program has invalid key hints.');
        }
        const ids = new Set();
        for (const script of target.scripts) {
            if (!isRecord(script) || typeof script.id !== 'string' || typeof script.opcode !== 'string' ||
                typeof script.startingFunction !== 'string' || !isRecord(script.procedures) || !isRecord(script.fields) ||
                !Array.isArray(script.broadcastParams) || (script.inputs !== undefined && !isRecord(script.inputs))) {
                throw new CompiledProgramError(`Compiled program has an invalid script in ${target.name}.`);
            }
            if (ids.has(script.id)) throw new CompiledProgramError(`Duplicate script id in ${target.name}.`);
            ids.add(script.id);
            for (const key of Object.keys(script.procedures)) {
                if (typeof script.procedures[key] !== 'string') {
                    throw new CompiledProgramError(`Compiled program has an invalid procedure in ${target.name}.`);
                }
            }
        }
    }
};

/**
 * Evaluate a program's sources and register them with the targets.
 * @param {object} runtime The runtime of a project that was loaded without blocks.
 * @param {object} program A validated program.
 * @throws {CompiledProgramError} when the program does not match the loaded project.
 */
const installProgram = (runtime, program) => {
    // First: nothing below may touch the program's text before the host vouched for it. (loadProject asks earlier
    // still; this keeps installProgram safe when it is called directly.)
    assertTrusted(runtime, program);
    validateProgram(program, runtime);
    const scenes = runtime.scenes;
    const originals = scenes ? scenes.allOriginalTargets() : runtime.targets.filter(t => t.isOriginal);
    if (originals.length !== program.targets.length) {
        throw new CompiledProgramError(
            `Compiled program has ${program.targets.length} targets but the project has ${originals.length}.`);
    }
    const byId = new Map(originals.map(t => [t.id, t]));
    const taken = new Set();
    const plan = [];
    for (const description of program.targets) {
        // Targets are matched by id: two scenes may each have a sprite called "Player".
        const target = byId.get(description.id);
        if (!target || taken.has(target) || Boolean(target.isStage) !== description.isStage || target.getName() !== description.name) {
            throw new CompiledProgramError(`Compiled program target not found in the project: ${description.name} (${description.id})`);
        }
        taken.add(target);
        if (Object.keys(target.blocks._blocks).length) {
            throw new CompiledProgramError(`${description.name} still has blocks; a compiled release must not carry them.`);
        }
        const registry = new Map();
        for (const script of description.scripts) {
            const evaluate = text => {
                const factory = jsexecute.scopedEval(text);
                if (typeof factory !== 'function') throw new CompiledProgramError(`Script factory in ${description.name} is not a function.`);
                return factory;
            };
            const procedures = {};
            for (const key of Object.keys(script.procedures)) procedures[key] = evaluate(script.procedures[key]);
            registry.set(script.id, {
                result: {startingFunction: evaluate(script.startingFunction), procedures, executableHat: script.executableHat},
                script
            });
        }
        plan.push({target, registry, scripts: description.scripts, keys: description.monitoredKeys});
    }
    // Everything evaluated: now change the runtime.
    for (const {target, registry, scripts, keys} of plan) {
        target.blocks._compiledScripts = registry;
        target.blocks._compiledScriptList = scripts;
        if (keys) target.blocks._monitoredKeys = keys.slice();
    }
    runtime._compilerBeforeRelease = runtime.compilerOptions;
    runtime.setCompilerOptions(Object.assign({}, program.compilerOptions, {enabled: true}));
    const numeric = new Set(program.numericVariables);
    for (const target of (scenes ? scenes.allOriginalTargets() : runtime.targets.filter(t => t.isOriginal))) {
        for (const id of Object.keys(target.variables)) {
            if (numeric.has(id)) NumericVariables.promote(target.variables[id], runtime);
        }
    }
    // The analysis reads blocks; there are none, and the program already says what it found.
    runtime._numericVariablesDirty = false;
    runtime._compiledProgramInstalled = true;
    runtime._scriptOpcodePresence = null;
    log.info(`compiled program installed: ${plan.reduce((n, p) => n + p.registry.size, 0)} scripts`);
};

module.exports = {ABI, CompiledProgramError, exportProgram, validateProgram, installProgram, assertTrusted, inspectRelease, programDigest, trustDigest,
    runtimeFingerprint, revisionOf, NEEDS_BLOCK_GRAPH, Cast};
