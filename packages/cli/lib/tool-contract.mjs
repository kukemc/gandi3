/** Runtime-neutral tool contract: browser, CLI, HTTP bridge and MCP share these schemas and policies. */
import {ARCHIVE_BYTES} from './transfer.mjs';
const object = (properties = {}, required = []) => ({type: 'object', properties, required, additionalProperties: false});
const string = (minLength = 0, maxLength) => ({type: 'string', minLength, ...(maxLength === undefined ? {} : {maxLength})});
const number = (minimum, maximum, integer = false) => ({type: integer ? 'integer' : 'number',
    ...(minimum === undefined ? {} : {minimum}), ...(maximum === undefined ? {} : {maximum})});
const boolean = {type: 'boolean'};
const enumeration = values => ({type: 'string', enum: values});
const array = (items, minItems, maxItems) => ({type: 'array', items,
    ...(minItems === undefined ? {} : {minItems}), ...(maxItems === undefined ? {} : {maxItems})});
const union = (...anyOf) => ({anyOf});
const record = additionalProperties => ({type: 'object', additionalProperties});
const scalar = union(string(), number(), boolean);
const runner = enumeration(['background', 'host-stage']);
const sceneRef = string(1, 200);
const state = {variables: array(string()), lists: array(string()), sprites: array(string()), locals: boolean,
    scene: sceneRef, scenes: boolean, engine: boolean};
const kind = enumeration(['blocks', 'code', 'script', 'variables', 'svg', 'png', 'pixels', 'solid', 'audio', 'font', 'score',
    'overview', 'guide', 'sprite', 'order', 'rig', 'library', 'folder', 'test', 'scene', 'effect']);
const collab = " In a collaborative room, writes are checked against the paired user's own permissions and synced in real time; results carry collab status.";
const descriptors = [];
const tool = (name, description, properties = {}, required = [], effects = ['read'], approval = [], revision = null) => {
    descriptors.push({name, description, inputSchema: object(properties, required), effects,
        binding: effects.every(effect => effect === 'read') ? 'none' : 'session', approval, revision});
};
tool('get_overview', 'Summarize the paired project and virtual file kinds.');
tool('dev_addon', 'Inspect or exercise a trusted development session. upload sends standalone JavaScript from an authorized CLI; the editor asks before the first load. Cannot enable development mode or grant trust.',
    {action: enumeration(['list','inspect','logs','validate','reload','test','capture','upload','unload']), id: string(1,128),
        kind: enumeration(['extension','plugin']), filename: string(1,255), source: string(1,4 * 1024 * 1024), watched: boolean}, ['action'],
    ['third-party-code'], ['extension-install']);
tool('list_files', 'List virtual files with ids, paths, kinds, revisions and encoding; filter by prefix/kind/exclude. Rig files (kind "rig") are hidden by default and counted in the result (then {files, hidden:{rig}, hint}); pass includeRig:true, kind:"rig", or your own exclude to list them.',
    {prefix: string(), kind: union(kind, array(kind)), exclude: union(kind, array(kind)), includeRig: boolean});
tool('project_outline', 'Paged scene/sprite/script outline. Read this first for large projects.',
    {page: number(1, undefined, true), pageSize: number(1, 200, true)});
tool('list_scenes', 'Read-only scene overview: every scene with id, name, path (directory prefix /<name>~<id6> of all its files), order, isEntry, isForeground, isEditing, state (unloaded|loading|dormant|live), paused, receivesInput, threadCount, cloneCount, its sprites (name, id, path, shared) and stage path; sharedSprites (cross-scene sprites, their scenes or "*"; their files live under /全局~shared); entryScene, editingScene, foregroundScene. Every scene also has a scene.json file (kind "scene") whose name, order and isEntry:true are writable.');
tool('scene_edit', 'Change the scenes of the project (needs gandi bind; the first change of an AI turn saves a restore point, and undo_turn cannot undo scene operations step by step: use restore). action: create {name, copyFrom?} | rename {scene, name} | duplicate {scene, name?} | delete {scene, confirm:true} (without confirm it only reports what would be deleted: sprites, blocks, scene-switch references; sprites go to the recycle bin first) | reorder {scene, index} | set_entry {scene} | move_sprite {sprite, scene} | copy_sprite {sprite, scene} | set_sprite_scenes {sprite, scenes: "*" | [scene…] | null} (cross-scene sprites live under /全局~shared; null returns it to the foreground scene) | set_variable_scope {variable, scope: scene|global|local, scene?, sprite?, confirm?} (impact first; confirm:true to apply; "scene" keeps the variable in the scene given by scene, default the one being edited) | edit {scene} (switches the scene the USER is editing: avoid it, every file works in any loaded scene by path). scene is a full id, a name or an id prefix; sprite is an id, a directory path or a name (ambiguous names list candidates). Nothing but edit moves the user view. Results carry the scenes table and pathMap {oldDirectory: newDirectory|null} for renamed, moved or deleted directories, and created[]. Errors: E_SCENE_LAST, E_SCENE_BUSY, E_SCENE_UNLOADED, E_SCENE_ENTRY_STATE, E_SCENE_NAME_TAKEN, E_UNKNOWN_SCENE, E_SCENE_AMBIGUOUS, E_UNKNOWN_SPRITE, E_AMBIGUOUS_SPRITE, E_SPRITE_STAGE, E_VARIABLE_SCOPE.' + collab,
    {action: enumeration(['create', 'rename', 'duplicate', 'delete', 'reorder', 'set_entry', 'edit', 'move_sprite', 'copy_sprite',
        'set_sprite_scenes', 'set_variable_scope']), scene: sceneRef, name: string(1, 64), copyFrom: sceneRef, index: number(0, undefined, true),
    sprite: string(1, 512), scenes: union(enumeration(['*']), {type: 'null'}, array(sceneRef, 1, 50)), variable: string(1, 512),
    scope: enumeration(['scene', 'global', 'local']), confirm: boolean}, ['action'], ['project-write'], [],
    'no file revision; the scene table is read fresh. delete and set_variable_scope need confirm:true after the dry run');
tool('read_file', 'Read a virtual file by ID or path; binary content is base64. Optional offset/limit return bounded UTF-8 line ranges with the authoritative full-file revision; merge edits into the full read, never overwrite a file with only a partial range. Block pages fold list declarations of more than 20 items or 2 KB to [/* N items */] (writing the placeholder back keeps the list unchanged); pass full:true for the unabridged text. If the page uses extensions that are not installed they are installed first, which runs third-party code (same approval path as writes, an authorized device skips the prompt; result carries installedExtensions); if that is impossible the page comes back as a read-only preview with degraded:true and missingExtensions, and writing a page that still contains such blocks fails with E_DEGRADED_WRITE.',
    {ref: string(1), offset: number(1, undefined, true), limit: number(1, 2000, true), full: boolean}, ['ref']);
const queryFilters = {glob: string(1, 256), prefix: string(), kind: union(kind, array(kind, 0, 32)),
    include: array(string(1, 256), 0, 32), exclude: array(string(1, 256), 0, 32),
    sort: enumeration(['path', 'id']), limit: number(1, 500, true), cursor: string(1, 1024)};
tool('find_files', 'Find virtual project file paths with glob (*, ?, whole-segment **), kind filters, stable sorting and revision-bound cursor pagination. Readonly metadata; never searches the host filesystem.', queryFilters);
tool('search_files', 'Search bounded UTF-8 project text with literal text, a block opcode (syntax "opcode": motion_movesteps is found as motion.movesteps) or safe fixed-width regex, case sensitivity, glob filters, 1-based UTF-16 locations/context and match/file/count output. Unsupported regex constructs fail; skipped/partial scans are explicit. Block pages are searched as printed text (long list declarations are folded to [/* N items */], then folded:true and totalExact:false); pages that use missing extensions are searched as read-only previews first and extensions are installed (third-party code, installedExtensions) only for the pages that matched. Cursor rejects any project revision/query change.',
    {...queryFilters, query: string(1, 256), syntax: enumeration(['literal', 'regex', 'opcode']), caseSensitive: boolean,
        mode: enumeration(['matches', 'files', 'count']), context: number(0, 5, true)}, ['query']);
tool('check', 'Validate DSL without modifying the project. With content it never installs extensions; without content (check the page as stored) it installs the extensions that page misses first, like read_file (installedExtensions), and a page that still has missing-extension blocks reports E_DEGRADED_WRITE.',
    {ref: string(1), content: string()}, ['ref']);
tool('get_blocks_help', 'Look up exact current-schema DSL syntax by opcode or block text.',
    {query: string(), limit: number(1, 100, true), offset: number(0, undefined, true), paged: boolean}, ['query']);
tool('get_guide', 'Read the authoritative runtime guide topic.',
    {topic: enumeration(['syntax', 'variables', 'procedures', 'frames', 'diagnostics', 'scripts', 'project', 'organize', 'scenes', 'data-structures', 'examples', 'timing', 'performance', 'score', 'comments', 'extensions', 'physics', 'particles', 'lighting', 'camera-hud', 'solid', 'ui-motion', 'shaders', 'testing', 'assertions', 'development', 'recommended-extensions', 'organization', 'layout', 'project-settings'])}, ['topic']);
tool('list_extensions', 'Read-only bounded discovery across configured bundled, extension-service and loaded-from-url sources (default limit 50). Search multilingual introductions or block metadata with literal task words; count is returned entries, total is matching entries and scan/source status reports incomplete discovery. Not an enumeration of the entire Internet or of a community marketplace; inert catalogue/source text may require network, never installation or code execution.', {
    query: string(0, 256), limit: number(1, 200, true), offset: number(0, 10000, true), paged: boolean,
    source: enumeration(['bundled', 'extension-service', 'loaded-from-url', 'all']), tag: string(0, 64),
    loaded: boolean, searchIn: enumeration(['introduction', 'blocks', 'all']), includeHidden: boolean
});
tool('lookup_extension', 'Read-only exact library or community marketplace ID detail lookup with enhanced introduction/source metadata. Network failure means unknown, not absent; never installs or executes extension code.',
    {extensionId: string(1, 128)}, ['extensionId']);
tool('get_extension_blocks', 'Read-only paged block preview for an exact extension ID. auto prefers loaded runtime metadata; static parses inert source AST without installation/execution. Static previews are partial, nonauthoritative and runnable:false; dynamic menus remain unknown. Inspect source/scan failures before drawing conclusions.', {
    extensionId: string(1, 128), query: string(0, 256), limit: number(1, 200, true), offset: number(0, 10000, true),
    source: enumeration(['auto', 'runtime', 'static'])
}, ['extensionId']);
tool('list_extension_sources', 'Read-only configured extension source/status discovery, including incomplete or failed sources and a configured (unenumerable) community marketplace. Lists all configured sources, not all Internet extensions. Catalogue fetches are inert text, may use network and never install/execute code or write project CAS state.');
tool('add_extension', 'Install an exact extension ID (not a raw URL) only after human approval; may execute third-party code.' + collab,
    {extensionId: string(1, 128)}, ['extensionId'], ['project-write', 'third-party-code'], ['extension-install']);
tool('write_file', 'Write a virtual file at its recorded revision; baseRev:null creates a page/script/folder, <scene-dir>/<new-name>/sprite.json (any loaded scene, the editing scene does not change; /全局~shared/<new-name>/sprite.json makes a cross-scene sprite; unloaded scene -> E_SCENE_UNLOADED) or /自动化/tests/<safe-name>.json saved suite; query guide project/variables/testing for recipes. Binary content is base64. A block page that still contains blocks of uninstalled extensions is read-only (E_DEGRADED_WRITE; install them first).' + collab,
    {ref: string(1), content: string(), baseRev: union(string(1), {type: 'null'})}, ['ref', 'content', 'baseRev'],
    ['project-write', 'conditional-extension-install'], ['missing-extension-install'], 'baseRev required; null only for creation');
tool('write_files', 'Write several virtual files as one batch: every change is staged and checked first, then committed in the given order; if one fails the earlier ones are rolled back (best-effort CAS rollback). Each change is {ref, content, baseRev} like write_file (baseRev null creates; binary content is base64) or {ref, baseRev, delete:true}. Optional baseSha256 (sha256 of the content the edit was based on): when the revision moved only through shared dependencies (block pages hash the project variables and procedures) and the file still has that content, it is written at its current revision instead of failing; within one batch this also holds for revisions moved by earlier writes of the same batch. Order creations parent first: a new <scene>/<sprite>/sprite.json before files under it. dryRun stages and checks without writing. Used by gandi push.' + collab,
    {changes: array(object({ref: string(1), content: string(), baseRev: union(string(1), {type: 'null'}), delete: boolean,
        baseSha256: string(64, 64)}, ['ref', 'baseRev']), 1, 2000),
        dryRun: boolean}, ['changes'], ['project-write', 'conditional-extension-install'], ['missing-extension-install'],
    'every change carries its own baseRev; null only for creation');
const editArgs = {ref: string(1), baseRev: string(1),
    edits: array(object({oldText: string(1, 512 * 1024), newText: string(0, 512 * 1024), replaceAll: boolean},
        ['oldText', 'newText']), 1, 50)};
tool('preview_edit', 'Preview exact sequential text replacements against the original file revision. Returns diff/checks without writes, binding, approval or extension installation. Incomplete prechecks never install extensions.',
    editArgs, ['ref', 'baseRev', 'edits']);
tool('edit_file', 'Commit exact sequential text replacements against the original file revision using the same checks as preview_edit. Never installs missing extensions; incomplete prechecks reject before mutation; a page that still contains blocks of uninstalled extensions is a read-only preview and is rejected (E_DEGRADED_WRITE).' + collab,
    editArgs, ['ref', 'baseRev', 'edits'], ['project-write'], [], 'baseRev required; creation is not supported');
tool('validate_test_suite', 'Validate saved-suite JSON content and assertion/run grammar without executing tests, loading a runner, writing project state or installing extensions. Returns validity and bounded diagnostics.',
    {content: string(1, 256 * 1024)}, ['content']);
tool('run_test_suite', 'Run a saved /自动化/tests/<safe-name>.json at expectedRev. Requires an executable project; each selected case uses a fresh background realm from one captured project snapshot. No host-project mutation or automatic extension installation. Inspect explicit passed, summary, errors and partial diagnostics.',
    {ref: string(1), expectedRev: string(1), caseNames: array(string(1, 100), 1, 20)}, ['ref', 'expectedRev'],
    ['background-execution'], [], 'expectedRev required');
tool('apply_patch', 'Apply *** Begin Patch / Add, Update, Move to, Delete File / *** End Patch. Validates first; rollback is best-effort, not database atomicity. Pass original baseRevs to protect edits. dryRun validates without writing.' + collab,
    {patch: string(1), dryRun: boolean, baseRevs: record(string(1))}, ['patch'], ['project-write', 'conditional-extension-install'],
    ['missing-extension-install'], 'baseRevs should contain original revisions; missing revisions use current runtime policy');
tool('run_sandbox_js', 'Execute a saved /自动化/scripts/<name>.js at expectedRev in isolated QuickJS. Query get_guide scripts for main({vfs,tools,net,input,log}) and limits. Writes stage, but runner calls can commit before main ends; rollback is best-effort.' + collab,
    {path: string(1), expectedRev: string(1), input: {}, dryRun: boolean}, ['path', 'expectedRev'],
    ['project-write', 'sandbox-execution', 'conditional-network'], ['network-host-and-non-GET'], 'expectedRev required');
tool('arrange', 'Auto-arrange block scripts the way a person would lay them out: related scripts grouped (define next to its callers, broadcast senders next to receivers), entry hats on the left, real sizes packed into roughly a 16:9 screen, attached comments beside their blocks. ref is a block page, a sprite or omitted (whole project). mode all (default) re-lays everything except locked frames; lost only moves scripts piled on identical coordinates. dryRun returns the plan without writing. One undo step in the editor (Ctrl+Z); undo:true reverts the last arrange. Positions only: block ids, variables and code are untouched.' + collab,
    {ref: string(), mode: enumeration(['all', 'lost']), dryRun: boolean, undo: boolean}, [], ['project-write']);
tool('changes_since', 'Files changed since the last call; first call records a baseline.');
tool('list_turns', 'List AI turns and their changed files.');
tool('begin_turn', 'Start an undoable AI turn and save a browser-local restore point.', {title: string(0, 200)}, [], ['local-history-write']);
tool('undo_turn', 'Undo an AI turn with revision and permission checks; report files skipped due to later edits.' + collab,
    {turnId: string()}, [], ['project-write'], [], 'runtime compares full recorded revisions');
tool('save_restore_point', 'Save the whole project in browser-local restore storage.', {label: string(0, 200)}, [], ['local-history-write']);
tool('list_restore_points', 'List the browser-local versions of this project (version history), newest first: kind, name, auto summary and per-sprite changes.');
tool('delete_restore_points', 'Delete browser-local versions by id (assets no other version uses are freed too). Cloud and released versions are not touched.',
    {ids: array(string(1), 1, 500)}, ['ids'], ['local-history-write']);
tool('restore', 'Replace the whole project from a restore point. Runtime enforces collaboration policy.',
    {id: string(1)}, ['id'], ['project-replace']);
tool('run', 'Run frame-by-frame (default background VM; host-stage takes over the editor stage). frames is the execution limit, not seconds. setup changes running state only. Query runtime guides and inspect returned stopReason/state. Multi-scene projects: scene = starting scene (flag pressed in that scene), background = scenes started in the background before frame 0, scenes:true adds the scenes table; greenFlag:false keeps the foreground scene the project was saved with (reported as startedScene). Setup names may be written Scene:name or use setup.scene. runner host-stage with scene/background switches the stage the user is looking at, so it needs confirmHostStage:true (otherwise E_SCENE_HOST_STAGE); the background runner needs nothing.', {
    frames: number(1, 3600, true), until: array(string(), 1, 20), greenFlag: boolean, runner, confirmHostStage: boolean,
    capture: object({from: number(1, 3600, true), every: number(1, 3600, true)}),
    scene: sceneRef, background: array(sceneRef, 0, 20), scenes: boolean,
    inputs: array(object({frame: number(0, undefined, true), key: string(), down: boolean, hold: boolean,
        mouse: object({x: number(), y: number(), down: boolean}, ['x', 'y'])}, ['frame'])),
    read: object(state), sampleEvery: number(0, undefined, true), stopAfter: boolean, probe: {type: 'integer', enum: [0, 1, 2]}, realClock: boolean,
    setup: array(object({scene: sceneRef, frame: number(0, undefined, true), variables: record(scalar), lists: record(array(scalar)),
        sprites: record(object({x: number(), y: number(), direction: number(), size: number(), visible: boolean,
            costume: union(string(), number())})), broadcast: union(string(), array(string()))}), 0, 50)
}, [], ['runner-state-write', 'conditional-host-stage-write']);
tool('read_state', 'Read runner variables/lists/sprite state. Background is default; host-stage reads the editor stage. locals:true adds the local variables and lists (original and clones; lists give length plus the first items). engine:true adds what the engine extensions know about each sprite (physics body type, mass, velocity, awake/active, soft body nodes, lights) plus their warnings. Multi-scene: scene reads another scene (default = foreground; dormant scenes are readable, unloaded -> E_SCENE_UNLOADED), scenes:true adds the scenes table, a sprite name present in several scenes needs scene (E_AMBIGUOUS_SPRITE).', {...state, runner});
tool('assert', 'Check assertion strings against current runner state. Forms: name op value, Sprite.prop op value; in multi-scene projects prefix a scene: Scene:Hero.x > 0, "my scene":score == 1 (quote names with spaces).', {checks: array(string(), 1, 100), runner}, ['checks']);
tool('view', 'Render a file or current runner stage. Block pages support script/area/scale; audio supports from/to; scene renders another scene of the background runner (temporarily shown, then restored; E_SCENE_NOT_VISIBLE if it cannot be shown). Returns image and description.',
    {ref: string(), script: string(), runner, capabilities: boolean, surface: enumeration(['renderer']), format: enumeration(['png', 'jpeg']), area: object({x: number(), y: number(), width: {...number(0), exclusiveMinimum: 0},
        height: {...number(0), exclusiveMinimum: 0}}, ['x', 'y', 'width', 'height']),
    scale: {...number(0, 16), exclusiveMinimum: 0}, costume: string(), from: number(0), to: number(0), scene: sceneRef,
    width: number(45, 1600, true), height: number(45, 1200, true), background: string()});
tool('read_logs', 'Read diagnostics from an explicit runner (default background): actual clone states, probe, runtime exceptions and separately attributed page errors. Pure snapshot: never starts, reloads or enables probing. Host static lint is separately labeled.',
    {runner, sprites: array(string(), 0, 100), limit: number(1, 200, true)});
tool('operation_status', 'Read bounded cached operation receipts from the original bound session, including waiting-approval/running/cancel/result and uncertain outcome. Optional exact ID recovers retained result/error without rerunning. Works after reset/disconnect with the original session binding; never automatically rebind.',
    {operationId: string(1, 128)}, [], ['session-receipt-read']);
tool('cancel_operation', 'Request cancellation of one current-session operation. Already committed third-party effects are not undone; inspect its receipt outcome before retrying.',
    {operationId: string(1, 128)}, ['operationId'], ['operation-cancel']);
tool('export_project', 'Export the currently bound whole project as native SB3 (all scenes/pages/rig/library/assets) without executing scripts, installing extensions or changing host settings/comments. Returns bounded archive manifest/hash and private base64 content. No host path accepted. maxBytes caps the compressed archive (hard cap 256 MiB); maxUncompressedBytes caps project.json plus all assets unpacked (default and hard cap 256 MiB, lower it to fail fast). Concurrent changes/cancel discard output; existing authorized asset hydration may still occur.',
    {format: enumeration(['sb3']), maxBytes: number(1, ARCHIVE_BYTES, true), maxUncompressedBytes: number(1, 268435456, true)}, [], ['project-read', 'private-data-export']);
tool('runner_status', 'Report background runner load/staleness status.');
tool('runner_reload', 'Reload the current project into the background runner; run state starts over.', {}, [], ['runner-state-write']);
const projectSettings = {framerate: number(0, 250, true), maxClones: union(number(0, 100000, true), enumeration(['unlimited'])),
    rendererPreference: enumeration(['webgpu', 'webgl']),
    turbo: boolean, compiled: boolean, hq: boolean, fencing: boolean, interpolation: boolean, enhancedBlocks: boolean,
    stageWidth: number(1, 4096, true), stageHeight: number(1, 4096, true)};
tool('get_project_settings', 'Read project-level settings saved with the project: rendererPreference ("webgpu" by default or "webgl"), framerate (0 = display refresh), maxClones ("unlimited" = no cap), turbo, compiled, hq (canvases of extensions such as Advanced Pen drawn at screen resolution; the built-in pen always is), fencing, interpolation, enhancedBlocks, stageWidth, stageHeight.');
tool('set_project_settings', 'Change project-level settings (same keys as get_project_settings). They are part of the project: requires gandi bind, collaboration edit permission, and returns before/after plus the keys that changed. Values outside the documented ranges are rejected, never clamped.' + collab,
    projectSettings, [], ['project-write'], [], 'settings have no revision; the last write wins');
tool('scene_runtime', 'Control scenes of the RUNNER only (never edits the project): start/stop/show/pause/resume/set_input/switch/restart/load/unload/unload_idle. scene is a full id, a scene name or an id prefix (ambiguous -> E_SCENE_AMBIGUOUS, unknown -> E_UNKNOWN_SCENE). start runs a scene in the background by default (scripts and sounds run, no picture; background:false also brings it to the foreground); show changes the foreground while the old one keeps running; switch = stop the old + start the new + show, params (scalars) reach the target via the scene-parameter blocks; restart restarts the foreground scene (params allowed); set_input enables keyboard for a background scene (enabled, default true). unload refuses the foreground scene (E_SCENE_UNLOAD_FOREGROUND), the entry scene (E_SCENE_UNLOAD_ENTRY) and a loading one (E_SCENE_LOADING). Returns the resulting scenes table. The runner is paused: advance frames with run (greenFlag:false). runner host-stage is refused (E_SCENE_HOST_STAGE) unless confirmHostStage:true because it changes the editor stage the user is looking at.',
    {action: enumeration(['start', 'stop', 'show', 'pause', 'resume', 'set_input', 'switch', 'restart', 'load', 'unload', 'unload_idle']),
        scene: sceneRef, background: boolean, params: record(scalar), enabled: boolean, runner, confirmHostStage: boolean},
    ['action'], ['runner-state-write', 'conditional-host-stage-write']);
tool('runner_close', 'Close the background runner and free its memory.', {}, [], ['runner-state-write']);
const freeze = value => {
    if (value && typeof value === 'object') { for (const child of Object.values(value)) freeze(child); Object.freeze(value); }
    return value;
};
// Pointers for things an agent cannot find from the tool that looks closest: write_file cannot delete.
const addNote = (name, note) => { const found = descriptors.find(item => item.name === name); if (found) found.description += note; };
addNote('write_file', ' It never deletes: to delete a sprite, costume, sound, page, folder or asset use apply_patch "*** Delete File: PATH" (CLI: gandi rm PATH --confirm); to remove or rename a variable edit variables.json (guide variables).');
addNote('list_files', ' Collision hulls, lights, particle emitters, physics and materials are rig files under <sprite>/装配/<object>/ (kind "rig"); read one, then write_file it back (guide physics|particles|lighting). Particle effects themselves (layers, GLSL shaders, motion code) are kind "effect" under /粒子效果/ (guide particles).');
export const toolDescriptors = freeze(descriptors);
export const toolContract = freeze(Object.fromEntries(toolDescriptors.map(descriptor => [descriptor.name, descriptor])));
const failure = (code, message, path) => Object.assign(new Error(message), {code, path});
const validate = (schema, value, path) => {
    if (schema.anyOf) {
        for (const candidate of schema.anyOf) { try { validate(candidate, value, path); return; } catch { /* try next */ } }
        throw failure('E_ARGS', `${path} does not match an allowed type`, path);
    }
    if (schema.enum && !schema.enum.includes(value)) throw failure('E_ARGS', `${path} must be one of ${schema.enum.join(', ')}`, path);
    if (!schema.type) return;
    const type = schema.type;
    const valid = type === 'null' ? value === null : type === 'object' ? value !== null && typeof value === 'object' && !Array.isArray(value) :
        type === 'array' ? Array.isArray(value) : type === 'integer' ? Number.isSafeInteger(value) :
            type === 'number' ? typeof value === 'number' && Number.isFinite(value) : typeof value === type;
    if (!valid) throw failure('E_ARGS', `${path} must be ${type}`, path);
    if (type === 'object') {
        for (const key of schema.required ?? []) if (!Object.hasOwn(value, key)) throw failure('E_ARGS', `${path}.${key} is required`, `${path}.${key}`);
        for (const [key, child] of Object.entries(value)) {
            const known = Object.hasOwn(schema.properties ?? {}, key);
            if (!known && schema.additionalProperties === false) throw failure('E_ARGS', `Unknown argument ${path}.${key}`, `${path}.${key}`);
            const rule = known ? schema.properties[key] : schema.additionalProperties;
            if (rule && typeof rule === 'object') validate(rule, child, `${path}.${key}`);
        }
    }
    if (type === 'array') {
        if (value.length < (schema.minItems ?? 0) || value.length > (schema.maxItems ?? Infinity)) throw failure('E_ARGS', `${path} has invalid item count`, path);
        value.forEach((child, index) => validate(schema.items, child, `${path}[${index}]`));
    }
    if (type === 'string' && (value.length < (schema.minLength ?? 0) || value.length > (schema.maxLength ?? Infinity)))
        throw failure('E_ARGS', `${path} has invalid string length`, path);
    if ((type === 'number' || type === 'integer') && (value < (schema.minimum ?? -Infinity) || value > (schema.maximum ?? Infinity) ||
        (schema.exclusiveMinimum !== undefined && value <= schema.exclusiveMinimum))) throw failure('E_ARGS', `${path} is out of range`, path);
};
export const validateToolArgs = (name, args) => {
    const descriptor = Object.hasOwn(toolContract, name) ? toolContract[name] : null;
    if (!descriptor) throw failure('E_TOOL', `Unknown tool: ${name}`);
    validate(descriptor.inputSchema, args, 'args');
    if (name === 'dev_addon') {
        if (args.action === 'upload') {
            if (args.id !== undefined || !args.kind || !args.source?.trim() || !/^[^/\\\x00-\x1f]+\.m?js$/i.test(args.filename ?? '') ||
                new TextEncoder().encode(args.source).length > 4 * 1024 * 1024) {
                throw failure('E_ARGS', 'upload requires kind, a .js/.mjs basename and standalone JavaScript (max 4 MiB)');
            }
        } else if (Object.keys(args).some(key => key !== 'action' && key !== 'id') || (args.action === 'list') !== !args.id) {
            throw failure('E_ARGS', 'Expected only action and module id (no id for list)');
        }
    }
    return args;
};
/** Only apply_patch / arrange dryRun is transport-readonly. Script dryRun can still perform approved network I/O. */
export const isReadonlyTool = (name, args = {}) => {
    validateToolArgs(name, args);
    return toolContract[name].binding === 'none' || ((name === 'apply_patch' || name === 'arrange') && args.dryRun === true);
};
export const requiresBinding = (name, args = {}) => !isReadonlyTool(name, args);
/** A score write renders audio (GM instruments first load a large soundfont); a batch write does many files. */
export const timeoutFor = (name, args = {}) => name === 'run' || name === 'run_sandbox_js' || name === 'run_test_suite' ||
    name === 'write_files' ? 180000 : name === 'view' || name === 'export_project' ? 60000 :
    name === 'write_file' && typeof args?.ref === 'string' && args.ref.endsWith('.score.json') ? 120000 : 30000;
/** Upper bound for any per-call timeout override (GANDI_CLI_TIMEOUT_MS / --timeout). */
export const MAX_TIMEOUT_MS = 600000;
export const clampTimeout = ms => Math.min(MAX_TIMEOUT_MS, Math.max(1000, Math.floor(ms)));
export const isProjectGeneration = value => (typeof value === 'string' && value.length > 0 && value.length <= 256) ||
    (Number.isSafeInteger(value) && value >= 0);
export const contractVersion = 1;
/**
 * Fingerprint of the exact tool schemas (FNV-1a over their JSON). The hub validates requests with the contract it was
 * started with; a CLI from newer source sends arguments an old hub rejects, so the two compare fingerprints.
 */
export const contractFingerprint = (() => {
    const text = JSON.stringify(toolDescriptors);
    let hash = 0x811c9dc5;
    for (let index = 0; index < text.length; index++) {
        hash ^= text.charCodeAt(index);
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash.toString(16).padStart(8, '0');
})();

// Do not treat policy metadata as approval: the browser must still recheck context, revisions and permissions.
