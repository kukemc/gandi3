/**
 * @fileoverview
 * An SB3 serializer and deserializer. Parses provided
 * JSON and then generates all needed scratch-vm runtime structures.
 */

const vmPackage = require('../../package.json');
const Frames = require('../engine/frame');
const Runtime = require('../engine/runtime');
const Blocks = require('../engine/blocks');
const Sprite = require('../sprites/sprite');
const Variable = require('../engine/variable');
const Comment = require('../engine/comment');
const MonitorRecord = require('../engine/monitor-record');
const StageLayering = require('../engine/stage-layering');
const log = require('../util/log');
const uid = require('../util/uid');
const {downgradeBlocks, restoreBlocks} = require('../util/extensible-blocks');
const MathUtil = require('../util/math-util');
const StringUtil = require('../util/string-util');
const VariableUtil = require('../util/variable-util');
const compress = require('./tw-compress-sb3');

const {loadCostume} = require('../import/load-costume.js');
const {loadSound} = require('../import/load-sound.js');
const {deserializeCostume, deserializeSound} = require('./deserialize-assets.js');
const {loadGandiAsset} = require('../import/gandi-load-asset');
const {placeholderCostumeJSON, stripPlaceholderCostumes} = require('./empty-costume');
const {normalizeCodeFiles, topLevelBlocks, fileOfComment, fileOfFrame, layOutFiles, offsetForBlock, stripLayout} =
    require('../util/code-files');
const {
    TREE_VERSION, migrateLegacyFolders, normalizeAliases, aliasesAreEmpty, normalizeFolders, normalizeAutoFolders, normalizeOrder, normalizeFolderStyles, normalizePath
} = require('../util/folder-tree');

const {
    renameLegacyEngineIds, renameLegacyEngineIdsInTargets, renameLegacyEngineIdsInBlocks
} = require('./legacy-engine-ids');

const hasOwnProperty = Object.prototype.hasOwnProperty;

/**
 * Infer only the known native engines from stored assembly sections, not from the
 * untrusted project extensions list. Disabled configurations still need their
 * engine/editor metadata when reopened. Keep this symmetric with serialization.
 * @param {object} target Serialized or flattened target
 * @param {Set<string>} extensions Dependency accumulator
 */
const addRigExtensionDependencies = (target, extensions) => {
    const record = value => value && typeof value === 'object' && !Array.isArray(value);
    const rig = target && target.extensionStorage && target.extensionStorage['gandi3.engine'];
    if (!record(rig)) return;
    const scene = record(rig.scene) ? rig.scene : {};
    if (record(scene.physicsWorld)) extensions.add('gandiPhysics');
    if (record(scene.lighting)) extensions.add('gandiLighting');
    if (record(scene.particles)) extensions.add('gandiParticles');
    for (const collection of [rig.objects, rig.costumes]) {
        if (!record(collection)) continue;
        for (const row of Object.values(collection)) {
            if (!record(row)) continue;
            const data = record(row.data) ? row.data : {};
            const items = record(row.items) ? row.items : {};
            if (record(data.physics) || (Array.isArray(items.hull) && items.hull.length)) {
                extensions.add('gandiPhysics');
            }
            // 受光 / 挡光那一节现在叫 lighting；material 是改名前的存档，读进来由扩展自己升
            if (record(data.lighting) || record(data.material) || (Array.isArray(items.light) && items.light.length)) {
                extensions.add('gandiLighting');
            }
            if (Array.isArray(items.emitter) && items.emitter.length) extensions.add('gandiParticles');
            // 动画是 VM 内置的，积木扩展跟着数据走（同瓦片地图），作品里没用积木也装上
            if (record(data.animation)) extensions.add('gandiAnimation');
        }
    }
};

/**
 * 粒子效果存在作品级的 configs 里（一个效果一个键），不在任何角色的装配里。只做了效果、
 * 既没用积木也没把它放到哪里的作品，重开时也要把粒子扩展装上，不然效果看着像丢了。
 * `witcatParticles` 是一整块存的旧键。和上面那个函数一样，存和读两边都要调。
 * @param {object} configs 作品的 gandi.configs
 * @param {Set<string>} extensions Dependency accumulator
 */
const addConfigExtensionDependencies = (configs, extensions) => {
    if (!configs || typeof configs !== 'object') return;
    for (const key of Object.keys(configs)) {
        if (key === 'gandiParticles' || key === 'witcatParticles' || key.startsWith('gandiParticles/')) {
            extensions.add('gandiParticles');
            return;
        }
    }
};

/**
 * @typedef {object} ImportedProject
 * @property {Array.<Target>} targets - the imported Scratch 3.0 target objects.
 * @property {ImportedExtensionsInfo} extensions - the ID of each extension actually used by this project.
 */

/**
 * @typedef {object} ImportedExtensionsInfo
 * @property {Set.<string>} extensionIDs - the ID of each extension actually in use by blocks in this project.
 * @property {Map.<string, string>} extensionURLs - map of ID => URL from project metadata. May not match extensionIDs.
 */

// Constants used during serialization and deserialization
const INPUT_SAME_BLOCK_SHADOW = 1; // unobscured shadow
const INPUT_BLOCK_NO_SHADOW = 2; // no shadow
const INPUT_DIFF_BLOCK_SHADOW = 3; // obscured shadow
// There shouldn't be a case where block is null, but shadow is present...

// Constants used during deserialization of an SB3 file
const CORE_EXTENSIONS = [
    'argument',
    'colour',
    'control',
    'data',
    'event',
    // 补帧控制（interpolation_*）是引擎自带的积木，不是扩展；不列在这里，作品存下来会多出一个
    // 叫 interpolation 的扩展，读回时装不上、弹「扩展加载失败」
    'interpolation',
    'looks',
    'math',
    'motion',
    'operator',
    'procedures',
    'sensing',
    'sound',
    'ccw' // ccw customize block prefix,like ccw_hat_parameter
];

// Constants referring to 'primitive' blocks that are usually shadows,
// or in the case of variables and lists, appear quite often in projects
// math_number
const MATH_NUM_PRIMITIVE = 4; // there's no reason these constants can't collide
// math_positive_number
const POSITIVE_NUM_PRIMITIVE = 5; // with the above, but removing duplication for clarity
// math_whole_number
const WHOLE_NUM_PRIMITIVE = 6;
// math_integer
const INTEGER_NUM_PRIMITIVE = 7;
// math_angle
const ANGLE_NUM_PRIMITIVE = 8;
// colour_picker
const COLOR_PICKER_PRIMITIVE = 9;
// text
const TEXT_PRIMITIVE = 10;
// event_broadcast_menu
const BROADCAST_PRIMITIVE = 11;
// data_variable
const VAR_PRIMITIVE = 12;
// data_listcontents
const LIST_PRIMITIVE = 13;

// Map block opcodes to the above primitives and the name of the field we can use
// to find the value of the field
const primitiveOpcodeInfoMap = {
    math_number: [MATH_NUM_PRIMITIVE, 'NUM'],
    math_positive_number: [POSITIVE_NUM_PRIMITIVE, 'NUM'],
    math_whole_number: [WHOLE_NUM_PRIMITIVE, 'NUM'],
    math_integer: [INTEGER_NUM_PRIMITIVE, 'NUM'],
    math_angle: [ANGLE_NUM_PRIMITIVE, 'NUM'],
    colour_picker: [COLOR_PICKER_PRIMITIVE, 'COLOUR'],
    text: [TEXT_PRIMITIVE, 'TEXT'],
    event_broadcast_menu: [BROADCAST_PRIMITIVE, 'BROADCAST_OPTION'],
    data_variable: [VAR_PRIMITIVE, 'VARIABLE'],
    data_listcontents: [LIST_PRIMITIVE, 'LIST']
};

// We don't enforce this limit, but Scratch does, so we need to handle it for compatibility.
const UPSTREAM_MAX_COMMENT_LENGTH = 8000;

/**
 * Serializes primitives described above into a more compact format
 * @param {object} block the block to serialize
 * @param {?Boolean} saveVarId Whether to save the variable ID or not
 * @return {array} An array representing the information in the block,
 * or null if the given block is not one of the primitives described above.
 */
const serializePrimitiveBlock = function (block, saveVarId, optXOffset) {
    // Returns an array represeting a primitive block or null if not one of
    // the primitive types above
    if (hasOwnProperty.call(primitiveOpcodeInfoMap, block.opcode)) {
        const primitiveInfo = primitiveOpcodeInfoMap[block.opcode];
        const primitiveConstant = primitiveInfo[0];
        const fieldName = primitiveInfo[1];
        const field = block.fields[fieldName];
        const primitiveDesc = [primitiveConstant, field.value];
        if (block.opcode === 'event_broadcast_menu') {
            primitiveDesc.push(field.id);
        } else if (block.opcode === 'data_variable' || block.opcode === 'data_listcontents') {
            primitiveDesc.push(field.id);
            if (block.topLevel) {
                // The offset is what keeps each file's scripts in its own
                // stretch of canvas; see util/code-files.
                primitiveDesc.push(Math.round((block.x || 0) + (optXOffset || 0)));
                primitiveDesc.push(block.y ? Math.round(block.y) : 0);
            }
            if (saveVarId) {
                primitiveDesc.push(block.id);
            }
        }
        return primitiveDesc;
    }
    return null;
};

/**
 * Serializes the inputs field of a block in a compact form using
 * constants described above to represent the relationship between the
 * inputs of this block (e.g. if there is an unobscured shadow, an obscured shadow
 * -- a block plugged into a droppable input -- or, if there is just a block).
 * Based on this relationship, serializes the ids of the block and shadow (if present)
 *
 * @param {object} inputs The inputs to serialize
 * @return {object} An object representing the serialized inputs
 */
const serializeInputs = function (inputs) {
    const obj = Object.create(null);
    for (const inputName in inputs) {
        if (!hasOwnProperty.call(inputs, inputName)) continue;
        // if block and shadow refer to the same block, only serialize one
        if (inputs[inputName].block === inputs[inputName].shadow) {
            // has block and shadow, and they are the same
            obj[inputName] = [
                INPUT_SAME_BLOCK_SHADOW,
                inputs[inputName].block
            ];
        } else if ([void 0, null].includes(inputs[inputName].shadow)) {
            // does not have shadow
            obj[inputName] = [
                INPUT_BLOCK_NO_SHADOW,
                inputs[inputName].block
            ];
        } else {
            // block and shadow are both present and are different
            obj[inputName] = [
                INPUT_DIFF_BLOCK_SHADOW,
                inputs[inputName].block,
                inputs[inputName].shadow
            ];
        }
    }
    return obj;
};

/**
 * Serialize the fields of a block in a more compact form.
 * @param {object} fields The fields object to serialize
 * @return {object} An object representing the serialized fields
 */
const serializeFields = function (fields) {
    const obj = Object.create(null);
    for (const fieldName in fields) {
        if (!hasOwnProperty.call(fields, fieldName)) continue;
        obj[fieldName] = [fields[fieldName].value];
        if (Object.prototype.hasOwnProperty.call(fields[fieldName], 'id')) {
            obj[fieldName].push(fields[fieldName].id || null);
        }
    }
    return obj;
};

/**
 * Serialize the given block in the SB3 format with some compression of inputs,
 * fields, and primitives.
 * @param {object} block The block to serialize
 * @param {?Boolean} saveVarId Whether to save the variable ID or not
 * @return {object | array} A serialized representation of the block. This is an
 * array if the block is one of the primitive types described above or an object,
 * if not.
 */
const serializeBlock = function (block, saveVarId, optXOffset) {
    const serializedPrimitive = serializePrimitiveBlock(block, saveVarId, optXOffset);
    if (serializedPrimitive) return serializedPrimitive;
    // If serializedPrimitive is null, proceed with serializing a non-primitive block
    const obj = Object.create(null);
    obj.opcode = block.opcode;
    // NOTE: this is extremely important to serialize even if null;
    // not serializing `next: null` results in strange behavior with block
    // execution
    obj.next = block.next;
    obj.parent = block.parent;
    obj.inputs = serializeInputs(block.inputs);
    obj.fields = serializeFields(block.fields);
    obj.shadow = block.shadow;
    if (typeof block.hidden !== 'undefined') {
        obj.hidden = block.hidden;
    }
    if (typeof block.locked !== 'undefined') {
        obj.locked = block.locked;
    }
    if (block.topLevel) {
        obj.topLevel = true;
        // See util/code-files: files are laid side by side on the way out.
        obj.x = Math.round((block.x || 0) + (optXOffset || 0));
        obj.y = block.y ? Math.round(block.y) : 0;
    } else {
        obj.topLevel = false;
    }
    if (block.mutation) {
        obj.mutation = block.mutation;
    }
    if (block.comment) {
        obj.comment = block.comment;
    }
    return obj;
};

/**
 * Serialize the given frame.
 * @param {object} frame The frame to serialize
 * @return {object} A serialized representation of the frame.
 */
const serializeFrame = function (frame) {
    const obj = Object.create(null);
    obj.id = frame.id;
    obj.title = frame.title;
    obj.color = frame.color;
    obj.locked = frame.locked;
    obj.collapsed = frame.collapsed;
    obj.blocks = frame.blocks;
    obj.width = frame.width;
    obj.height = frame.height;
    obj.x = frame.x;
    obj.y = frame.y;
    return obj;
};

/**
 * Compresses the serialized inputs replacing block/shadow ids that refer to
 * one of the primitives with the primitive itself. E.g.
 *
 * blocks: {
 *      aUidForMyBlock: {
 *          inputs: {
 *               MYINPUT: [1, 'aUidForAnUnobscuredShadowPrimitive']
 *          }
 *      },
 *      aUidForAnUnobscuredShadowPrimitive: [4, 10]
 *      // the above is a primitive representing a 'math_number' with value 10
 * }
 *
 * becomes:
 *
 * blocks: {
 *      aUidForMyBlock: {
 *          inputs: {
 *               MYINPUT: [1, [4, 10]]
 *          }
 *      }
 * }
 * Note: this function modifies the given blocks object in place
 * @param {object} block The block with inputs to compress
 * @param {objec} blocks The object containing all the blocks currently getting serialized
 * @return {object} The serialized block with compressed inputs
 */
const compressInputTree = function (block, blocks) {
    // This is the second pass on the block
    // so the inputs field should be an object of key - array pairs
    const serializedInputs = block.inputs;
    for (const inputName in serializedInputs) {
        // don't need to check for hasOwnProperty because of how we constructed
        // inputs
        const currInput = serializedInputs[inputName];
        // traverse currInput skipping the first element, which describes whether the block
        // and shadow are the same
        for (let i = 1; i < currInput.length; i++) {
            if (!currInput[i]) continue; // need this check b/c block/shadow can be null
            const blockOrShadowID = currInput[i];
            // replace element of currInput directly
            // (modifying input block directly)
            const blockOrShadow = blocks[blockOrShadowID];
            if (Array.isArray(blockOrShadow)) {
                currInput[i] = blockOrShadow;
                // Modifying blocks in place!
                delete blocks[blockOrShadowID];
            }
        }
    }
    return block;
};

/**
 * Get sanitized non-core extension ID for a given sb3 opcode.
 * Note that this should never return a URL. If in the future the SB3 loader supports loading extensions by URL, this
 * ID should be used to (for example) look up the extension's full URL from a table in the SB3's JSON.
 * @param {!string} opcode The opcode to examine for extension.
 * @return {?string} The extension ID, if it exists and is not a core extension.
 */
const getExtensionIdForOpcode = function (opcode) {
    // Allowed ID characters are those matching the regular expression [\w-.]: A-Z, a-z, 0-9, hyphen ("-") and dot (".") .
    const index = opcode.indexOf('_');
    const forbiddenSymbols = /[^\w-.]/g;
    const prefix = opcode.substring(0, index).replace(forbiddenSymbols, '-');
    if (CORE_EXTENSIONS.indexOf(prefix) === -1) {
        if (prefix !== '') return prefix;
    }
};

/**
 * @param {Set<string>|string[]} extensionIDs Project extension IDs
 * @param {Runtime} runtime
 * @returns {Record<string, string>|null} extension ID -> URL map, or null if no custom extensions.
 */
const getExtensionURLsToSave = (extensionIDs, runtime) => {
    // Extension manager only exists when runtime is wrapped by VirtualMachine
    if (!runtime.extensionManager) {
        return null;
    }

    // We'll save the extensions in the format:
    // {
    //   "extensionid": "https://...",
    //   "otherid": "https://..."
    // }
    // Which lets the VM know which URLs correspond to which IDs, which is useful when the project
    // is being loaded. For example, if the extension is eventually converted to a builtin extension
    // or if it is already loaded, then it doesn't need to fetch the script again.
    const extensionURLs = runtime.extensionManager.getExtensionURLs();
    const toSave = {};
    for (const extension of extensionIDs) {
        const url = extensionURLs[extension];
        if (typeof url === 'string') {
            toSave[extension] = url;
        }
    }
    if (Object.keys(toSave).length === 0) {
        return null;
    }
    return toSave;
};

/**
 * Serialize the given blocks object (representing all the blocks for the target
 * currently being serialized.)
 * @param {object} blocks The blocks to be serialized
 * @param {?Boolean} saveVarId Whether to save the variable ID or not
 * @return {Array} An array of the serialized blocks with compressed inputs and
 * compressed primitives and the list of all extension IDs present
 * in the serialized blocks.
 */
const serializeBlocks = function (blocks, saveVarId, optXOffsets) {
    const obj = Object.create(null);
    const extensionIDs = new Set();
    for (const blockID in blocks) {
    if (!Object.prototype.hasOwnProperty.call(blocks, blockID)) continue;
        obj[blockID] = serializeBlock(blocks[blockID], saveVarId,
            optXOffsets && optXOffsets[blockID]);
        const extensionID = getExtensionIdForOpcode(blocks[blockID].opcode);
        if (extensionID) {
            extensionIDs.add(extensionID);
        }
    }
    // once we have completed a first pass, do a second pass on block inputs
    for (const blockID in obj) {
        // don't need to do the hasOwnProperty check here since we
        // created an object that doesn't get extra properties/functions
        const serializedBlock = obj[blockID];
        // caution, this function deletes parts of this object in place as
        // it's traversing it
        obj[blockID] = compressInputTree(serializedBlock, obj);
        // second pass on connecting primitives to serialized inputs directly
    }
    // Do one last pass and remove any top level shadows (these are caused by
    // a bug: LLK/scratch-vm#1011, and this pass should be removed once that is
    // completely fixed)
    for (const blockID in obj) {
        const serializedBlock = obj[blockID];
        // If the current block is serialized as a primitive (e.g. it's an array
        // instead of an object), AND it is not one of the top level primitives
        // e.g. variable getter or list getter, then it should be deleted as it's
        // a shadow block, and there are no blocks that reference it, otherwise
        // they would have been compressed in the last pass)
        if (Array.isArray(serializedBlock) &&
            [VAR_PRIMITIVE, LIST_PRIMITIVE].indexOf(serializedBlock[0]) < 0) {
            log.warn(`Found an unexpected top level primitive with block ID: ${blockID}; deleting it from serialized blocks.`);
            delete obj[blockID];
        }
    }
    return [obj, Array.from(extensionIDs)];
};

/**
 * @param {unknown} blocks Output of serializeStandaloneBlocks
 * @returns {{blocks: Block[], extensionURLs: Map<string, string>}}
 */
const deserializeStandaloneBlocks = blocks => {
    // deep clone to ensure it's safe to modify later
    blocks = JSON.parse(JSON.stringify(blocks));
    renameLegacyEngineIdsInBlocks(blocks);

    if (blocks.extensionURLs) {
        const extensionURLs = new Map();
        for (const [id, url] of Object.entries(blocks.extensionURLs)) {
            extensionURLs.set(id, url);
        }
        return {
            blocks: blocks.blocks,
            extensionURLs
        };
    }

    // Vanilla Scratch format is just a list of block objects
    return {
        blocks,
        extensionURLs: new Map()
    };
};

/**
 * @param {Block[]} blocks List of block objects.
 * @param {Runtime} runtime Runtime
 * @returns {object} Something that can be understood by deserializeStandaloneBlocks
 */
const serializeStandaloneBlocks = (blocks, runtime) => {
    const extensionIDs = new Set();
    for (const block of blocks) {
        const extensionID = getExtensionIdForOpcode(block.opcode);
        if (extensionID) {
            extensionIDs.add(extensionID);
        }
    }
    const extensionURLs = getExtensionURLsToSave(extensionIDs, runtime);
    if (extensionURLs) {
        return {
            blocks,
            // same format as project.json
            extensionURLs: extensionURLs
        };
    }
    // Vanilla Scratch always just uses the block array as-is. To reduce compatibility concerns
    // we too will use that when possible.
    return blocks;
};

/**
 * Serialize the given costume.
 * @param {object} costume The costume to be serialized.
 * @return {object} A serialized representation of the costume.
 */
const serializeCostume = function (costume) {
    const obj = Object.create(null);
    obj.id = costume.id;
    // 资源库条目引用：有才写，老作品的 JSON 一个字节不多；老编辑器和 scratch-parser 都不认识它，会静默放行
    if (typeof costume.libraryId === 'string') obj.libraryId = costume.libraryId;
    obj.assetId = costume.assetId;
    obj.name = costume.name;
    // 文件夹是独立字段，名字是纯名字；不认识它的编辑器只是看不到文件夹。没放进文件夹就不写
    if (typeof costume.folder === 'string' && costume.folder) obj.folder = costume.folder;

    const costumeToSerialize = costume.broken || costume;

    obj.bitmapResolution = costumeToSerialize.bitmapResolution;
    obj.dataFormat = costumeToSerialize.dataFormat.toLowerCase();

    obj.assetId = costumeToSerialize.assetId;

    // serialize this property with the name 'md5ext' because that's
    // what it's actually referring to. TODO runtime objects need to be
    // updated to actually refer to this as 'md5ext' instead of 'md5'
    // but that change should be made carefully since it is very
    // pervasive
    obj.md5ext = costumeToSerialize.md5;

    obj.rotationCenterX = costumeToSerialize.rotationCenterX;
    obj.rotationCenterY = costumeToSerialize.rotationCenterY;

    return obj;
};

/**
 * Serialize the given sound.
 * @param {object} sound The sound to be serialized.
 * @return {object} A serialized representation of the sound.
 */
const serializeSound = function (sound) {
    const obj = Object.create(null);
    obj.id = sound.id;
    if (typeof sound.libraryId === 'string') obj.libraryId = sound.libraryId;
    obj.name = sound.name;
    if (typeof sound.folder === 'string' && sound.folder) obj.folder = sound.folder;
    // 声音标签（原版增强，#602）。原版 Scratch 读到不认识的字段直接忽略
    if (Array.isArray(sound.tags) && sound.tags.length) obj.tags = sound.tags.slice();

    const soundToSerialize = sound.broken || sound;

    obj.assetId = soundToSerialize.assetId;
    obj.dataFormat = soundToSerialize.dataFormat.toLowerCase();
    obj.format = soundToSerialize.format;
    obj.rate = soundToSerialize.rate;
    obj.sampleCount = soundToSerialize.sampleCount;
    // serialize this property with the name 'md5ext' because that's
    // what it's actually referring to. TODO runtime objects need to be
    // updated to actually refer to this as 'md5ext' instead of 'md5'
    // but that change should be made carefully since it is very
    // pervasive
    obj.md5ext = soundToSerialize.md5;
    return obj;
};

// Using some bugs, it can be possible to get values like undefined, null, or complex objects into
// variables or lists. This will cause make the project unusable after exporting without JSON editing
// as it will fail validation in scratch-parser.
// To avoid this, we'll convert those objects to strings before saving them.
// NaN / Infinity 也不安全：JSON.stringify 把它们写成 null，下次打开就过不了校验（除以 0 存一次作品就坏了）。
// 换成字符串 'NaN' / 'Infinity'，Scratch 里读出来和原来一样。
const isVariableValueSafeForJSON = value => (
    (typeof value === 'number' && Number.isFinite(value)) ||
    typeof value === 'string' ||
    typeof value === 'boolean'
);
const makeSafeForJSON = value => {
    if (Array.isArray(value)) {
        let copy = null;
        for (let i = 0; i < value.length; i++) {
            if (!isVariableValueSafeForJSON(value[i])) {
                if (!copy) {
                    // Only copy the list when needed
                    copy = value.slice();
                }
                copy[i] = `${copy[i]}`;
            }
        }
        if (copy) {
            return copy;
        }
        return value;
    }
    if (isVariableValueSafeForJSON(value)) {
        return value;
    }
    return `${value}`;
};

/**
 * Serialize the given variables object.
 * @param {object} variables The variables to be serialized.
 * @return {object} A serialized representation of the variables. They get
 * separated by type to compress the representation of each given variable and
 * reduce duplicate information.
 */
const serializeVariables = function (variables) {
    const obj = Object.create(null);
    // separate out variables into types at the top level so we don't have
    // keep track of a type for each
    obj.variables = Object.create(null);
    obj.lists = Object.create(null);
    obj.broadcasts = Object.create(null);
    for (const varId in variables) {
        const v = variables[varId];

        if (v.type === Variable.BROADCAST_MESSAGE_TYPE) {
            obj.broadcasts[varId] = v.value; // name and value is the same for broadcast msgs
            continue;
        }
        if (v.type === Variable.LIST_TYPE) {
            obj.lists[varId] = [v.name, makeSafeForJSON(v.value)];
            if (v.isCloud) obj.lists[varId].push(true);
            continue;
        }

        // otherwise should be a scalar type
        // 普通变量的值不能是数组：makeSafeForJSON 会把数组原样放过（那是给列表用的），存出去就是一份打不开的作品。
        // 扩展往变量里塞数组 / 对象时存成 JSON 文字，内容不丢（和读档时的 repair-project 同一个规矩）。
        obj.variables[varId] = [v.name, Array.isArray(v.value) ? JSON.stringify(makeSafeForJSON(v.value)) : makeSafeForJSON(v.value)];
        // only scalar vars have the potential to be cloud vars
        if (v.isCloud) obj.variables[varId].push(true);
    }
    return obj;
};

const serializeComments = function (comments, optXOffsets) {
    const obj = Object.create(null);
    for (const commentId in comments) {
        if (!Object.prototype.hasOwnProperty.call(comments, commentId)) continue;
        const comment = comments[commentId];

        const serializedComment = Object.create(null);
        serializedComment.blockId = comment.blockId;
        // A comment sits with the scripts it is about, so it moves with the
        // file they were laid out into; see util/code-files.  A comment that
        // has never been placed keeps its null, which is how scratch-blocks
        // is told to put it beside its block when the project opens.
        serializedComment.x = typeof comment.x === 'number' ?
            comment.x + ((optXOffsets && optXOffsets[commentId]) || 0) :
            comment.x;
        serializedComment.y = comment.y;
        serializedComment.width = comment.width;
        serializedComment.height = comment.height;
        serializedComment.minimized = comment.minimized;

        if (comment.text.length > UPSTREAM_MAX_COMMENT_LENGTH) {
            // Upstream's scratch-parser will refuse to load projects if the text is too long, so to maximize
            // compatibility and minimize redundancy we'll store a truncated version in .text and the rest in
            // another field
            serializedComment.text = comment.text.substring(0, UPSTREAM_MAX_COMMENT_LENGTH);
            serializedComment.extraText = comment.text.substring(UPSTREAM_MAX_COMMENT_LENGTH);
        } else {
            serializedComment.text = comment.text;
        }

        obj[commentId] = serializedComment;
    }
    return obj;
};

/**
 * Serialize the given target. Only serialize properties that are necessary
 * for saving and loading this target.
 * @param {object} target The target to be serialized.
 * @param {Set} extensions A set of extensions to add extension IDs to
 * @param {?Boolean} saveVarId Whether to save the variable ID or not
 * @return {object} A serialized representation of the given target.
 */
const serializeTarget = function (target, extensions, saveVarId) {
    const obj = Object.create(null);
    let targetExtensions = [];
    obj.isStage = target.isStage;
    obj.name = obj.isStage ? 'Stage' : target.name;
    /*
     * 角色 id 写进文件：协作要各端对同一个角色说同一个 id，读档（parseScratchObject）本来就认 `id`。
     * 单独导出的 .sprite3 不带（serialize 的 targetId 分支会删掉），否则同一个角色文件导入两次会撞 id。
     */
    if (typeof target.id === 'string') obj.id = target.id;
    const vars = serializeVariables(target.variables);
    obj.variables = vars.variables;
    obj.lists = vars.lists;
    obj.broadcasts = vars.broadcasts;
    /*
     * The sprite's scripts, in files.
     *
     * The scripts themselves are serialized exactly as Scratch expects them --
     * this is still an ordinary project -- and the only difference is where
     * each file's scripts are placed on the canvas, so that a Scratch user
     * opening this sees the files side by side instead of one heap.  Which
     * script belongs to which file is written alongside, under a key Scratch
     * has never heard of and ignores.
     */
    let codeFiles = null;
    let blockOffsets = null;
    if (target.codeFiles && target.codeFiles.files && target.codeFiles.files.length) {
        codeFiles = normalizeCodeFiles(target.codeFiles);
        /*
         * 没登记页的脚本（或者登记的页已经没了）写明在第一页，和编辑器的规矩一样
         * （gandi-gui 的 files/codeFiles.ts：`assign[id] ?? 第一页`）。
         *
         * 不写的话存的时候它一步没挪（offsetForBlock 查不到页就是 0），读回来 stripLayout
         * 却按它站的位置给它找一页、减掉那一页的偏移：同一个框里登记过的脚本和框都挪了又挪回，
         * 只有它相对框错开一截，几次之后就在框外面了，甚至换到别的页上去（#298）。
         */
        {
            const ordered = codeFiles.files.slice().sort((a, b) => a.order - b.order);
            const known = new Set(ordered.map(file => file.id));
            const assign = Object.assign({}, codeFiles.assign);
            for (const top of topLevelBlocks(target.blocks)) {
                if (!known.has(assign[top.id])) assign[top.id] = ordered[0].id;
            }
            codeFiles = Object.assign({}, codeFiles, {assign});
        }
        const offsets = layOutFiles(codeFiles, target.blocks);
        blockOffsets = {};
        for (const blockId in target.blocks) {
            if (!Object.prototype.hasOwnProperty.call(target.blocks, blockId)) continue;
            blockOffsets[blockId] = offsetForBlock(codeFiles, offsets, blockId);
        }
        // Comments move with the file they are in, exactly as the scripts do.
        // Without this a note is written down where it sits on its own page
        // and read back as though it sat on page one, which walks it across
        // the canvas a little further on every save.
        for (const commentId in target.comments) {
            if (!Object.prototype.hasOwnProperty.call(target.comments, commentId)) continue;
            const fileId = fileOfComment(
                codeFiles.assign, target.blocks, commentId, target.comments[commentId]);
            blockOffsets[commentId] = (fileId && offsets[fileId]) || 0;
        }
        // Written down so that loading can take off exactly what was added.
        codeFiles = Object.assign({}, codeFiles, {
            files: codeFiles.files.map(file =>
                Object.assign({}, file, {x: offsets[file.id] || 0}))
        });
    }
    [obj.blocks, targetExtensions] = serializeBlocks(target.blocks, saveVarId, blockOffsets);
    /*
     * 可扩展积木降级成原版结构。
     *
     * 放在这里而不是更早：serializeBlocks 产出的是全新对象，可以随便改；再往前
     * 的 target.blocks 是运行时的活引用，动它会污染用户正在编辑的积木。
     *
     * 原版 scratch-blocks 碰到不认识的 opcode 会整份作品打不开，所以这一步不是
     * 锦上添花，是「存出去的东西还能不能给别人用」。
     */
    downgradeBlocks(obj.blocks, () => {
        let id = uid();
        while (obj.blocks[id]) {
            id = uid();
        }
        return id;
    });
    obj.comments = serializeComments(target.comments, blockOffsets);
    if (codeFiles) {
        obj.gandi = Object.assign({}, obj.gandi, {codeFiles});
    }
    /*
     * 文件夹：角色放在哪个文件夹（舞台级命名空间）、这个角色自己有哪些文件夹（含空的）。
     * 造型和声音各自的 folder 写在它们自己的记录里。都在 gandi 段里，Scratch 和老版 Gandi 看不见，
     * 名字是纯名字，功能不受影响。
     */
    {
        const tree = {};
        if (typeof target.folder === 'string' && target.folder) tree.folder = target.folder;
        const folders = normalizeFolders(target.folders);
        if (folders.length) tree.folders = folders;
        // 还没建出来的默认文件夹（等第一次用到再建）；没有就不写，旧作品读回来就是「不自动建」
        const autoFolders = normalizeAutoFolders(target.autoFolders);
        if (autoFolders.length) tree.autoFolders = autoFolders;
        // 每层的手动顺序；没排过就不写，旧版编辑器打开只是丢顺序
        const order = normalizeOrder(target.order);
        if (Object.keys(order).length) tree.order = order;
        // 文件夹的图标和颜色；旧版编辑器打开只是丢样式
        const folderStyles = normalizeFolderStyles(target.folderStyles);
        if (Object.keys(folderStyles).length) tree.folderStyles = folderStyles;
        if (Object.keys(tree).length) obj.gandi = Object.assign({}, obj.gandi, tree);
    }

    if (target.hasOwnProperty('frames')) {
        const frames = Object.create(null);
        for (const frameId in target.frames) {
            frames[frameId] = serializeFrame(target.frames[frameId]);
            /*
             * 框跟着它那一页的积木一起挪。
             *
             * 积木存出去时整页往右排开了（见上面的 blockOffsets），框原来不挪：在
             * Scratch / Gandi IDE 里打开，每串积木都相对框往左错开「这一页最左那串
             * 积木的 x」那么多，有的就掉到框外面去了。挪了多少记进 assign，读回来
             * 按同一个文件减掉。
             */
            if (codeFiles) {
                const fileId = fileOfFrame(codeFiles, target.blocks, frameId, target.frames[frameId]);
                const file = codeFiles.files.find(candidate => candidate.id === fileId);
                if (file) {
                    frames[frameId].x = (Number(frames[frameId].x) || 0) + (file.x || 0);
                    codeFiles.assign = Object.assign({}, codeFiles.assign, {[frameId]: fileId});
                }
            }
        }
        obj.frames = frames;
        if (codeFiles) {
            // 读回来时据此判断框挪没挪过：这之前存的作品框没挪，不能减。
            obj.gandi = Object.assign({}, obj.gandi, {
                codeFiles: Object.assign({}, codeFiles, {framesLaidOut: true})
            });
        }
    }

    // TODO remove this check/patch when (#1901) is fixed
    if (target.costumes.length === 0) {
        // 一张造型都没有是合法状态，下标恒为 0
        target.currentCostume = 0;
    } else if (target.currentCostume < 0 || target.currentCostume >= target.costumes.length) {
        log.warn(`currentCostume property for target ${target.name} is out of range`);
        target.currentCostume = MathUtil.clamp(target.currentCostume, 0, target.costumes.length - 1);
    }

    obj.currentCostume = target.currentCostume;
    obj.costumes = target.costumes.filter(item => !item.isRuntimeAsyncLoad).map(serializeCostume);
    if (obj.costumes.length === 0) {
        // 零造型的角色写一张占位造型：别的编辑器读到空数组会拒收或者抛错，读回来时认出它丢掉。
        // 见 serialization/empty-costume.js
        obj.costumes = [placeholderCostumeJSON()];
        obj.currentCostume = 0;
    }
    obj.sounds = target.sounds.filter(item => !item.isRuntimeAsyncLoad).map(serializeSound);
    if (Object.prototype.hasOwnProperty.call(target, 'volume')) obj.volume = target.volume;
    /*
     * layerOrder：舞台必须是 0，角色必须 >= 1（sb3 schema 的硬约束）。
     *
     * 写出一个不合规的值，代价是**整个作品再也打不开** —— 校验在解析之前跑，
     * 一条不过就整份拒绝，用户看到的是「角色和造型全没了」，而文件里其实一样
     * 不少。所以这里宁可不写：layerOrder 是可选的，缺了只是按面板顺序排层，
     * 而写错就是彻底打不开。
     *
     * 会写出 0 是因为 getLayerOrder() 在没有渲染器时返回 null（3.0 的舞台面板
     * 可以关掉），一串 null 被 reducedSortOrdering 压成了一串 0。
     */
    if (Object.prototype.hasOwnProperty.call(target, 'layerOrder')) {
        const order = target.layerOrder;
        const valid = typeof order === 'number' && Number.isFinite(order) &&
            (target.isStage ? order === 0 : order >= 1);
        if (valid) {
            obj.layerOrder = order;
        }
    }
    if (Object.prototype.hasOwnProperty.call(target, 'extractProperties')) obj.extractProperties = target.extractProperties;
    if (obj.isStage) { // Only the stage should have these properties
        if (Object.prototype.hasOwnProperty.call(target, 'tempo')) {
            obj.tempo = target.tempo;
        }
        if (Object.prototype.hasOwnProperty.call(target, 'videoTransparency')) {
            obj.videoTransparency = target.videoTransparency;
        }
        if (Object.prototype.hasOwnProperty.call(target, 'videoState')) {
            obj.videoState = target.videoState;
        }
        if (Object.prototype.hasOwnProperty.call(target, 'textToSpeechLanguage')) {
            obj.textToSpeechLanguage = target.textToSpeechLanguage;
        }
    } else { // The stage does not need the following properties, but sprites should
        obj.visible = target.visible;
        obj.x = target.x;
        obj.y = target.y;
        obj.size = target.size;
        obj.direction = target.direction;
        obj.draggable = target.draggable;
        obj.rotationStyle = target.rotationStyle;
        /*
         * 补帧：只在作者明说过的时候写出去。
         *
         * 没写就是「跟随上级」—— 作品设置里按文件夹配的那一层在加载时补上（见 runtime
         * 的 applyInterpolationConfig）。默认值不写进文件，和其它作品设置一个规矩。
         */
        if (target.interpolationSetting) {
            obj.interpolationMode = target.interpolationSetting;
        }
        if (typeof target.interpolationToleranceSetting === 'number') {
            obj.interpolationTolerance = target.interpolationToleranceSetting;
        }
        /*
         * 拉伸、旋转中心偏移、对话框样式：Gandi 独有的角色状态，记在 gandi 段里（原版
         * 会忽略它），默认值不写。
         */
        const extra = {};
        const stretch = target.stretch;
        if (Array.isArray(stretch) && (stretch[0] !== 100 || stretch[1] !== 100)) {
            extra.stretch = [stretch[0], stretch[1]];
        }
        const offset = target.rotationCenterOffset;
        if (Array.isArray(offset) && (offset[0] !== 0 || offset[1] !== 0)) {
            extra.rotationCenterOffset = [offset[0], offset[1]];
        }
        if (target.bubbleStyle) {
            extra.bubbleStyle = Object.assign({}, target.bubbleStyle);
        }
        // 瓦片地图：图块集、地图、各层的格子、现在显示第几张（见 engine/tilemap）
        const tilemapOwner = target.tilemapOwner;
        if (tilemapOwner && tilemapOwner.runtime && tilemapOwner.runtime.tilemaps) {
            const tilemap = tilemapOwner.runtime.tilemaps.serializeTarget(tilemapOwner);
            if (tilemap) extra.tilemap = tilemap;
        }
        if (Object.keys(extra).length) {
            obj.gandi = Object.assign({}, obj.gandi, extra);
        }
    }

    // 只挂装配、没有积木的扩展也必须随作品加载；否则粒子/灯在重开后静默消失。
    addRigExtensionDependencies(target, extensions);

    // Add found extensions to the extensions object
    targetExtensions.forEach(extensionId => {
        extensions.add(extensionId);
    });
    return obj;
};

/**
 * @param {Record<string, unknown>} extensionStorage extensionStorage object
 * @param {Set<string>} extensions extension IDs
 * @returns {Record<string, unknown>|null}
 */
const serializeExtensionStorage = (extensionStorage, extensions) => {
    const result = {};
    let isEmpty = true;
    for (const [key, value] of Object.entries(extensionStorage)) {
        /*
         * `gandi3.` 开头的键是编辑器自己的（引擎层的物体、挂点这些），不属于哪一个
         * 扩展 —— 按扩展 id 过滤会把它们全丢掉，所以一律保留。
         */
        const keep = extensions.has(key) || key.startsWith('gandi3.');
        if (keep && value !== null && typeof value !== 'undefined') {
            isEmpty = false;
            result[key] = extensionStorage[key];
        }
    }
    if (isEmpty) {
        return null;
    }
    return result;
};

const getSimplifiedLayerOrdering = function (targets) {
    const layerOrders = targets.map(t => t.getLayerOrder());
    /*
     * 没有渲染器时 getLayerOrder() 一律返回 null，一串 null 会被压成一串 0 ——
     * 而角色的 layerOrder 必须 >= 1，写出去的作品就再也打不开了（见 serializeTarget）。
     * 拿不到真实层序就退回「面板里的顺序」：舞台 0，角色从 1 往后数，这正是没有
     * 渲染器时唯一知道的、也是重新打开后会得到的层序。
     */
    if (layerOrders.some(order => typeof order !== 'number')) {
        let next = 1;
        return targets.map(t => (t.isStage ? 0 : next++));
    }
    return MathUtil.reducedSortOrdering(layerOrders);
};

const serializeMonitors = function (monitors, runtime, extensions) {
    // Monitors position is always stored as position from top-left corner in 480x360 stage.
    const xOffset = (runtime.stageWidth - 480) / 2;
    const yOffset = (runtime.stageHeight - 360) / 2;
    return monitors.valueSeq()
        // Don't include hidden monitors from extensions
        // https://github.com/LLK/scratch-vm/issues/2331
        .filter(monitorData => {
            const extensionID = getExtensionIdForOpcode(monitorData.opcode);
            if (!extensionID) {
                // Native block, always safe
                return true;
            }
            if (monitorData.visible) {
                extensions.add(extensionID);
                return true;
            }
            return false;
        })
        .map(monitorData => {
            const serializedMonitor = {
                id: monitorData.id,
                mode: monitorData.mode,
                opcode: monitorData.opcode,
                params: monitorData.params,
                spriteName: monitorData.spriteName,
                value: Array.isArray(monitorData.value) ? [] : 0,
                width: monitorData.width,
                height: monitorData.height,
                x: monitorData.x - xOffset,
                y: monitorData.y - yOffset,
                visible: monitorData.visible
            };
            if (monitorData.mode !== 'list') {
                serializedMonitor.sliderMin = monitorData.sliderMin;
                serializedMonitor.sliderMax = monitorData.sliderMax;
                serializedMonitor.isDiscrete = monitorData.isDiscrete;
            }
            return serializedMonitor;
        })
        // By default the sequence is lazily evaluated, but we want it to be evaluated right
        // now to update the used extension list.
        .toArray();
};

/**
 * 顶层收尾：扩展列表、扩展 URL、字体、meta，最后按需压缩。单场景与多场景两条路径共用，
 * 键的顺序就是老格式的顺序。
 * @param {object} obj 顶层对象
 * @param {Runtime} runtime 运行时
 * @param {Set.<string>} extensions 收集到的扩展 id
 * @param {?object} fonts fontManager.serializeJSON() 的结果
 * @param {{allowOptimization: boolean, gandiScenes: boolean}} options gandiScenes：在 meta 里标记多场景格式
 * @return {object} 填好的 obj
 */
const finishProjectJSON = function (obj, runtime, extensions, fonts, {allowOptimization = false, gandiScenes = false}) {
    obj.extensions = Array.from(extensions);
    const extensionURLs = getExtensionURLsToSave(extensions, runtime);
    if (extensionURLs) {
        obj.extensionURLs = extensionURLs;
    }

    if (fonts) {
        obj.customFonts = fonts;
    }

    // Assemble metadata
    const meta = Object.create(null);
    meta.semver = '3.0.0';
    // TW: There isn't a good reason to put the full version number in the json, so we don't.
    meta.vm = '0.2.0';
    if (runtime.origin) {
        meta.origin = runtime.origin;
    }

    // Attach full user agent string to metadata if available
    meta.agent = '';
    // TW: Never include full user agent to slightly improve user privacy
    // if (typeof navigator !== 'undefined') meta.agent = navigator.userAgent;

    // TW: Attach copy of platform information
    meta.platform = Object.assign({}, runtime.platform);
    // 用哪个编辑器存的：播放器和别的编辑器据此决定怎么打开（老编辑器不认识这个键，会照常忽略）。
    meta.editor = 'gandi3';
    if (gandiScenes) {
        // 老编辑器不认识这个键，照常只打开顶层 targets；新编辑器据此知道 scenes 里还有内容
        meta.gandiScenes = 1;
    }

    // Assemble payload and return
    obj.meta = meta;

    // 舞台尺寸：不是 480×360 就记进 gandi 段（2.0 的 16:9 是 640×360）。
    // 不用 TurboWarp 那种在舞台上留一条配置注释的办法 —— 作者会看见一条莫名其妙的注释。
    if (runtime.stageWidth !== 480 || runtime.stageHeight !== 360) {
        obj.gandi = Object.assign({}, obj.gandi, {stage: {width: runtime.stageWidth, height: runtime.stageHeight}});
    }

    if (allowOptimization) {
        compress(obj);
    }
    return obj;
};

/**
 * 有没有场景记录。作品装载中（记录还没建立）和没有场景管理器的运行时都走单场景路径。
 * @param {Runtime} runtime 运行时
 * @return {boolean} 是否按多场景格式写
 */
const hasSceneRecords = function (runtime) {
    return !!(runtime.scenes && Array.isArray(runtime.scenes.scenes) && runtime.scenes.scenes.length > 0);
};

/**
 * 一个场景的快照：target 面板顺序，以及每个 target 的图层下标。
 * 活动场景问渲染器；休眠场景的图层顺序存在记录里（舞台 0，角色按 layerOrder 从 1 起）。
 * @param {Runtime} runtime 运行时
 * @param {object} scene 场景记录
 * @return {{targets: Array.<RenderedTarget>, layerIndex: Array.<number>, writeLayerOrder: boolean}} 快照
 */
const snapshotScene = function (runtime, scene) {
    /*
     * 跨场景角色不属于任何一个场景，统一写进入口场景（见 serializeScenes）。这里不滤掉就会
     * 在当前场景里多存一份：同一个 id 出现两次，而且那一份不带 `scenes` 键，读回来变成普通角色。
     */
    const scenes = runtime.scenes;
    const shared = t => !!(scenes && scenes.isSharedTarget(t));
    // 判「在不在场上」看 scene.state，不看 targets === null：多个场景可以同时在场，
    // 各家的 target 在 runtime.targets 里是混着的，只能让 SceneManager 按 sceneId 挑出来。
    if (scenes ? scenes.isLive(scene) : !scene.targets) {
        const targets = scenes ?
            scenes.targetsOfScene(scene).filter(t => !shared(t)) :
            runtime.targets.filter(t => t.isOriginal && !shared(t));
        return {
            targets,
            layerIndex: getSimplifiedLayerOrdering(targets),
            // 与单场景路径一致：没有渲染器就不写 layerOrder
            writeLayerOrder: !!runtime.renderer
        };
    }
    const dormant = (scene.targets || []).filter(t => t && t.isOriginal && !shared(t));
    const stage = dormant.find(t => t.isStage) || null;
    // 舞台必须排在第一个：sb3 schema 只把 targets[0] 当舞台校验
    const targets = stage ? [stage].concat(dormant.filter(t => t !== stage)) : dormant;
    const sprites = (scene.layerOrder || []).filter(t => t !== stage && targets.indexOf(t) !== -1);
    targets.forEach(t => {
        if (t !== stage && sprites.indexOf(t) === -1) sprites.push(t);
    });
    return {
        targets,
        layerIndex: targets.map(t => (t.isStage ? 0 : sprites.indexOf(t) + 1)),
        writeLayerOrder: true
    };
};

/**
 * 这个场景的内容此刻只存在快照里吗。**加载中也算**：那时它的 targets 还是空的，
 * 恰好在加载途中存一次盘就会写出 `targets: []`，回读过不了校验，下次保存那个场景就没了。
 * @param {object} scene 场景记录
 * @return {boolean} 是不是快照态
 */
const isSnapshottedScene = function (scene) {
    return (scene.state === 'unloaded' || scene.state === 'loading') && typeof scene.json === 'string';
};

/**
 * 把一个休眠场景单独序列化成 `obj.scenes` 里那一项的形状。卸载场景时先照一张这样的快照，
 * 之后 `serializeScenes` 原样回填它 —— 否则卸载过的场景存盘时是 `targets: []`，
 * 回读时过不了校验被跳过，**下一次保存它就彻底不存在了**。
 *
 * 与 `serializeScenes` 里那一遍逐字节对齐：非入口舞台只写这个场景自己那一份私有变量
 * （全局变量在入口舞台上写一次），图层下标照 `snapshotScene`，跨场景角色滤掉
 * （它们写在入口场景名下）。**入口场景不能这样快照**：它的舞台写的是共享的那张全局变量表，
 * 而那张表在卸载之后还会继续变，存下来就是一份过期的全局变量。
 *
 * @param {Runtime} runtime 运行时
 * @param {object} scene 休眠场景记录（state 仍是 'dormant'，targets 还在）
 * @return {{json: object, targetIds: Array.<string>, extensions: Set.<string>}} 快照、每个 target 的 id
 *     （sb3 的 target JSON 里没有这个键，重载时靠它把 id 还原），以及这个场景用到的扩展 id
 */
const serializeOneScene = function (runtime, scene) {
    const extensions = new Set();
    const snapshot = snapshotScene(runtime, scene);
    const targets = snapshot.targets.map((target, index) => {
        let flat = Object.assign(target.toJSON(), {
            // toJSON 只提供通用面板状态，保存必须保留角色专有状态，避免场景快照丢数据。
            extensionStorage: target.extensionStorage,
            stretch: target.stretch,
            rotationCenterOffset: target.rotationCenterOffset,
            bubbleStyle: target.bubbleStyle
        });
        if (target.isStage) {
            // 只写这个场景自己那一份私有变量；**漏了它，卸载过的场景的变量会在下一次存盘时消失**。
            // toJSON 给的 variables 就是那个舞台自己的表，不能改它，换个浅拷贝
            const own = runtime.scenes && runtime.scenes.ownSceneVariables ?
                runtime.scenes.ownSceneVariables(target) :
                {};
            flat = Object.assign({}, flat, {variables: own});
        }
        if (snapshot.writeLayerOrder) {
            flat.layerOrder = snapshot.layerIndex[index];
        }
        return serializeTarget(flat, extensions, false);
    });
    // 扩展 id 收齐了才能写 extensionStorage（与 serializeScenes 的第二遍同理）
    snapshot.targets.forEach((target, index) => {
        const targetExtensionStorage = serializeExtensionStorage(target.extensionStorage, extensions);
        if (targetExtensionStorage) targets[index].extensionStorage = targetExtensionStorage;
    });
    const ownIds = new Set(snapshot.targets.map(t => t.id));
    const monitors = serializeMonitors(
        runtime.getMonitorState().filter(monitorData => ownIds.has(monitorData.targetId)),
        runtime, extensions);
    return {
        json: {id: scene.id, name: scene.name, targets, monitors},
        targetIds: snapshot.targets.map(t => t.id),
        extensions
    };
};

/**
 * 多场景作品。顶层 targets / monitors 是入口场景（老编辑器照常打开），其它场景各带自己的
 * targets 与角色专属 monitors 写在 scenes 里。
 *
 * **舞台变量分两半写**：全局变量只写在入口舞台上（每个场景重复一遍没有意义，而且它们本来
 * 就是同一个实例）；场景私有变量写在**它所属那个场景**的舞台上 —— 入口场景自己那些就在
 * 顶层 targets 里，别的场景那些在 `scenes[i].targets[0]` 里。哪些 id 是「私有」记在
 * `gandi.sceneVars.ids`。漏了这一步就等于把非入口场景的变量全部丢掉。
 * @param {Runtime} runtime 运行时
 * @param {object} obj 要填的顶层对象
 * @param {Set.<string>} extensions 收集到的扩展 id
 * @param {{allowOptimization: boolean, saveVarId: boolean}} options 与 serialize 相同
 * @return {object} 序列化结果
 */
const serializeScenes = function (runtime, obj, extensions, {allowOptimization, saveVarId}) {
    const scenes = runtime.scenes;
    // 每个场景的舞台各持有一张变量表，有几条路径改了前台那张却不发变量事件（协同的远程操作、
    // 广播回收、编译期补建变量）。存盘前对齐一次，别的场景才不会少变量。
    if (scenes.syncStageVariables) scenes.syncStageVariables();
    const records = scenes.scenes;
    const entryScene = records.find(s => s.id === scenes.entryId) || records[0];
    // 卸载过的场景没有 target 可取，它那一项由 scene.json 原样回填（见下面的 obj.scenes）
    const snapshots = records.map(scene =>
        (isSnapshottedScene(scene) ? null : snapshotScene(runtime, scene)));

    /*
     * 跨场景角色不属于任何一个场景，写进入口场景的 targets（老编辑器照常看得到它们），
     * 每个多写一个 `scenes` 键记名单。图层下标接着入口场景往后排：切场景后它们本来就在最前面，
     * 而且写成重复或 0 的下标会让整份作品过不了 sb3 校验。
     *
     * **写在它在角色列表里原来的位置**，不是一律接到最后：读档按 targets 的先后排角色列表，
     * 接到最后的话，用户拖到普通角色上面的模块存一次再打开就掉到了下面。位置按 runtime.targets
     * 找 —— 插在它后面第一个入口场景角色的前面。入口场景不在前台时（正在编辑别的场景）
     * 这些角色不在 runtime.targets 里，那就还是接到最后。舞台永远是第一个。
     */
    const sharedTargets = scenes.sharedTargets ? scenes.sharedTargets() : [];
    if (sharedTargets.length > 0 && snapshots[records.indexOf(entryScene)]) {
        const entrySnapshot = snapshots[records.indexOf(entryScene)];
        let nextLayer = entrySnapshot.layerIndex.reduce((max, order) => Math.max(max, order), 0);
        const pane = runtime.targets;
        const first = entrySnapshot.targets.length > 0 && entrySnapshot.targets[0].isStage ? 1 : 0;
        sharedTargets.forEach(target => {
            const layer = ++nextLayer;
            let at = entrySnapshot.targets.length;
            const p = pane.indexOf(target);
            if (p !== -1) {
                for (let i = p + 1; i < pane.length; i++) {
                    const j = entrySnapshot.targets.indexOf(pane[i]);
                    if (j !== -1) {
                        at = j;
                        break;
                    }
                }
            }
            at = Math.max(at, first);
            entrySnapshot.targets.splice(at, 0, target);
            entrySnapshot.layerIndex.splice(at, 0, layer);
        });
    }

    // 第一遍：所有场景的所有 target 共用一个 extensions 集合
    const serializedByScene = snapshots.map((snapshot, sceneIndex) => {
        // 卸载过的场景：没有快照，它那一项走回填
        if (!snapshot) return null;
        const isEntry = records[sceneIndex] === entryScene;
        return snapshot.targets.map((target, index) => {
            let flat = Object.assign(target.toJSON(), {
                // toJSON 只提供通用面板状态，保存必须保留角色专有状态，避免场景快照丢数据。
                extensionStorage: target.extensionStorage,
                stretch: target.stretch,
                rotationCenterOffset: target.rotationCenterOffset,
                bubbleStyle: target.bubbleStyle
            });
            if (target.isStage && !isEntry) {
                // 只写这个场景自己那一份私有变量；全局变量在入口舞台上写一次就够了。
                // toJSON 给的 variables 是那个舞台自己的表，不能改它，换个浅拷贝
                const own = scenes.ownSceneVariables ? scenes.ownSceneVariables(target) : {};
                flat = Object.assign({}, flat, {variables: own});
            }
            if (snapshot.writeLayerOrder) {
                flat.layerOrder = snapshot.layerIndex[index];
            }
            const serialized = serializeTarget(flat, extensions, saveVarId);
            // 不是跨场景角色时是 null，这个键就不写
            const sceneSet = scenes.sceneSetOf ? scenes.sceneSetOf(target) : null;
            if (sceneSet) serialized.scenes = sceneSet;
            return serialized;
        });
    });
    // 第二遍：哪个 target 用到哪个扩展要看全部场景，扩展 id 收齐了才能写 extensionStorage
    snapshots.forEach((snapshot, sceneIndex) => {
        if (!snapshot) return;
        snapshot.targets.forEach((target, index) => {
            const targetExtensionStorage = serializeExtensionStorage(target.extensionStorage, extensions);
            if (targetExtensionStorage) {
                serializedByScene[sceneIndex][index].extensionStorage = targetExtensionStorage;
            }
        });
    });
    const fonts = runtime.fontManager.serializeJSON();

    const globalExtensionStorage = serializeExtensionStorage(runtime.extensionStorage, extensions);
    if (globalExtensionStorage) {
        obj.extensionStorage = globalExtensionStorage;
    }

    obj.targets = serializedByScene[records.indexOf(entryScene)];

    // 监视器按 targetId 归属：全局的、找不到归属的、入口场景的写顶层，其余跟着各自的场景
    const monitorState = runtime.getMonitorState();
    const sceneIdOfMonitor = monitorData => {
        if (!monitorData.targetId) return null;
        const scene = scenes.sceneOfTarget(monitorData.targetId);
        return scene ? scene.id : null;
    };
    obj.monitors = serializeMonitors(monitorState.filter(monitorData => {
        const sceneId = sceneIdOfMonitor(monitorData);
        return sceneId === null || sceneId === entryScene.id;
    }), runtime, extensions);
    obj.scenes = records.map((scene, sceneIndex) => {
        if (scene === entryScene) return {id: scene.id, name: scene.name};
        if (isSnapshottedScene(scene)) {
            /*
             * 卸载过的场景：原样回填卸载那一刻照的快照。**这一步漏了就等于删作品** ——
             * 现取 target 会得到 targets: []，回读时过不了 sb3 校验被跳过，下次保存那个场景就没了。
             * 名字和 id 用记录里的当前值：卸载之后还能改名。
             */
            const snapshot = JSON.parse(scene.json);
            const restored = typeof scenes.exportUnloadedScene === 'function' ?
                scenes.exportUnloadedScene(scene, snapshot, serializeTarget, extensions) : snapshot;
            restored.id = scene.id;
            restored.name = scene.name;
            // 扩展集合是靠逐个 serializeTarget 累出来的，回填绕过了那一遍：卸载时算好的影子索引
            // 在这里并回去，否则这个场景独用的社区扩展 URL（gandi.wildExtensions 按集合过滤）会被丢掉
            if (scene.extensionIds) scene.extensionIds.forEach(id => extensions.add(id));
            return restored;
        }
        return {
            id: scene.id,
            name: scene.name,
            targets: serializedByScene[sceneIndex],
            monitors: serializeMonitors(
                monitorState.filter(monitorData => sceneIdOfMonitor(monitorData) === scene.id),
                runtime, extensions)
        };
    });
    obj.entryScene = entryScene.id;
    obj.currentScene = scenes.currentId === null ? entryScene.id : scenes.currentId;

    const gandi = runtime.gandi.serialize(extensions);
    if (gandi) {
        obj.gandi = gandi;
    }
    // 资源库表跟 gandi 段并排写，不放进 Gandi.serialize：那份会整个并进 .sprite3，导入端 Gandi.merge 又静默丢掉。
    // 条目与文件夹都空时是 null，不写键，老作品一个字节不多
    const library = runtime.library ? runtime.library.serialize() : null;
    if (library) {
        obj.gandi = Object.assign({}, obj.gandi, {library});
    }
    /*
     * 场景变量：同样并排写，不进 Gandi.serialize。没有场景变量时是 null，不写这个键 ——
     * 没有这个键就是老作品，读回来所有舞台变量都是全局变量，绝不能悄悄变成「仅本场景」。
     * 只记「哪些 id 是私有的」，值就在各自场景的舞台 JSON 里（见 serializeScenes 的说明）。
     */
    const sceneVars = scenes.serializeSceneVars ? scenes.serializeSceneVars() : null;
    if (sceneVars) {
        obj.gandi = Object.assign({}, obj.gandi, {sceneVars});
    }
    obj.gandi = Object.assign({}, obj.gandi, projectTreeExtras(runtime));
    return finishProjectJSON(obj, runtime, extensions, fonts, {allowOptimization, gandiScenes: true});
};

/**
 * 整个作品级别的文件夹格式信息：版本号（有它就是新格式，载入时不再迁移）和别名表。
 * 迁移失败过的作品不写版本号，下次打开再试一次。
 * @param {!Runtime} runtime 运行时
 * @return {object} 要并进 gandi 段的键
 */
const projectTreeExtras = function (runtime) {
    const extras = {};
    // 输入系统的配置（动作、组、绑定、触屏控件）：作者在输入面板里改过才写，老作品一个字节不多
    const input = runtime.input ? runtime.input.serialize() : null;
    if (input) extras.input = input;
    if (!runtime.treeMigrationFailed) extras.treeVersion = TREE_VERSION;
    // 新流程不再写别名表（name 不改了）；只有版本 2 作品还原失败时才把没用上的别名留着，下次打开再试
    if (runtime.treeMigrationFailed && runtime.treeAliases && !aliasesAreEmpty(runtime.treeAliases)) extras.aliases = runtime.treeAliases;
    return extras;
};

/**
 * Serializes the specified VM runtime.
 * @param {!Runtime} runtime VM runtime instance to be serialized.
 * @param {string=} targetId Optional target id if serializing only a single target
 * @return {object} Serialized runtime instance.
 */
const serialize = function (runtime, targetId, {allowOptimization = false, saveVarId = false} = {}) {
    // Fetch targets
    const obj = Object.create(null);
    // Create extension set to hold extension ids found while serializing targets
    const extensions = new Set();
    if (!targetId) addConfigExtensionDependencies(runtime.gandi && runtime.gandi.configs, extensions);
    // 输入系统是作品级的开关：作者在输入面板里启用了、还没拖积木，下次打开也得是启用的
    if (!targetId && runtime.input && runtime.input.active) extensions.add('gandiInput');
    if (!targetId && hasSceneRecords(runtime)) {
        return serializeScenes(runtime, obj, extensions, {allowOptimization, saveVarId});
    }
    let originalTargetsToSerialize;
    if (targetId) {
        // 休眠场景里的角色也能单独导出
        const target = runtime.getTargetById(targetId) ||
            (runtime.scenes ? runtime.scenes.getTargetInAnyScene(targetId) : null);
        // The target may not exist.
        originalTargetsToSerialize = target ? [target] : [];
    } else {
        originalTargetsToSerialize = runtime.targets.filter(target => target.isOriginal);
    }

    const layerOrdering = getSimplifiedLayerOrdering(originalTargetsToSerialize);

    const flattenedOriginalTargets = originalTargetsToSerialize.map(t => Object.assign(t.toJSON(), {
        // 单角色导出和普通工程保存同样不能只取通用面板状态。
        extensionStorage: t.extensionStorage,
        stretch: t.stretch,
        rotationCenterOffset: t.rotationCenterOffset,
        bubbleStyle: t.bubbleStyle
    }));

    // If the renderer is attached, and we're serializing a whole project (not a sprite)
    // add a temporary layerOrder property to each target.
    if (runtime.renderer && !targetId) {
        flattenedOriginalTargets.forEach((t, index) => {
            t.layerOrder = layerOrdering[index];
        });
    }

    const serializedTargets = flattenedOriginalTargets.map(t => serializeTarget(t, extensions, saveVarId))
        .map((serialized, index) => {
            // can't serialize extensionStorage until the list of used extensions is fully known
            const target = originalTargetsToSerialize[index];
            const targetExtensionStorage = serializeExtensionStorage(target.extensionStorage, extensions);
            if (targetExtensionStorage) {
                serialized.extensionStorage = targetExtensionStorage;
            }
            return serialized;
        });
    const fonts = runtime.fontManager.serializeJSON();
    if (targetId) {
        const target = serializedTargets[0];
        // .sprite3 是给别的作品用的，不带本作品里的 id
        if (target) delete target.id;
        const gandi = runtime.gandi.serialize(extensions);
        if (extensions.size) {
            // Vanilla Scratch doesn't include extensions in sprites, so don't add this if it's not needed
            // target.extensions = Array.from(extensions);
        }
        const extensionURLs = getExtensionURLsToSave(extensions, runtime);
        if (extensionURLs) {
            // target.extensionURLs = extensionURLs;
        }
        if (fonts) {
            // target.customFonts = fonts;
        }
        if (gandi) {
            // Merged: serializeTarget may have put the sprite's code files
            // here already, and they travel with an exported sprite.
            target.gandi = Object.assign({}, target.gandi, gandi);
        }
        // 有这个版本号，导入端就知道名字已经是纯名字，不再按前缀拆
        if (target) target.gandi = Object.assign({}, target.gandi, {treeVersion: TREE_VERSION});
        // .sprite3 只带这个角色引用到的条目（名字、文件夹随角色走），没有 folders / version；
        // 导入端 adoptSprite 按 md5 对接，跨作品的 libraryId 只是提示不是身份
        const rendered = originalTargetsToSerialize[0];
        const library = runtime.library && rendered ? runtime.library.serializeFor(rendered) : null;
        if (library) {
            target.gandi = Object.assign({}, target.gandi, {library});
        }
        return target;
    }

    const globalExtensionStorage = serializeExtensionStorage(runtime.extensionStorage, extensions);
    if (globalExtensionStorage) {
        obj.extensionStorage = globalExtensionStorage;
    }

    obj.targets = serializedTargets;

    obj.monitors = serializeMonitors(runtime.getMonitorState(), runtime, extensions);
    const gandi = runtime.gandi.serialize(extensions);
    if (gandi) {
        obj.gandi = gandi;
    }
    // 同 serializeScenes：资源库表并排写，空则不写键
    const library = runtime.library ? runtime.library.serialize() : null;
    if (library) {
        obj.gandi = Object.assign({}, obj.gandi, {library});
    }
    obj.gandi = Object.assign({}, obj.gandi, projectTreeExtras(runtime));

    return finishProjectJSON(obj, runtime, extensions, fonts, {allowOptimization});
};

/**
 * Deserialize a block input descriptors. This is either a
 * block id or a serialized primitive, e.g. an array
 * (see serializePrimitiveBlock function).
 * @param {string | array} inputDescOrId The block input descriptor to be serialized.
 * @param {string} parentId The id of the parent block for this input block.
 * @param {boolean} isShadow Whether or not this input block is a shadow.
 * @param {object} blocks The entire blocks object currently in the process of getting serialized.
 * @return {object} The deserialized input descriptor.
 */
const deserializeInputDesc = function (inputDescOrId, parentId, isShadow, blocks, blockId) {
    // due to a collaboration error, some blocks have a shadow of "␀".
    if (inputDescOrId === '␀') return null;
    if (!Array.isArray(inputDescOrId)) return inputDescOrId;
    const primitiveObj = Object.create(null);
    const newId = blockId || uid();
    primitiveObj.id = newId;
    primitiveObj.next = null;
    primitiveObj.parent = parentId;
    primitiveObj.shadow = isShadow;
    primitiveObj.inputs = Object.create(null);
    // need a reference to parent id
    switch (inputDescOrId[0]) {
    case MATH_NUM_PRIMITIVE: {
        primitiveObj.opcode = 'math_number';
        primitiveObj.fields = {
            NUM: {
                name: 'NUM',
                value: inputDescOrId[1]
            }
        };
        primitiveObj.topLevel = false;
        break;
    }
    case POSITIVE_NUM_PRIMITIVE: {
        primitiveObj.opcode = 'math_positive_number';
        primitiveObj.fields = {
            NUM: {
                name: 'NUM',
                value: inputDescOrId[1]
            }
        };
        primitiveObj.topLevel = false;
        break;
    }
    case WHOLE_NUM_PRIMITIVE: {
        primitiveObj.opcode = 'math_whole_number';
        primitiveObj.fields = {
            NUM: {
                name: 'NUM',
                value: inputDescOrId[1]
            }
        };
        primitiveObj.topLevel = false;
        break;
    }
    case INTEGER_NUM_PRIMITIVE: {
        primitiveObj.opcode = 'math_integer';
        primitiveObj.fields = {
            NUM: {
                name: 'NUM',
                value: inputDescOrId[1]
            }
        };
        primitiveObj.topLevel = false;
        break;
    }
    case ANGLE_NUM_PRIMITIVE: {
        primitiveObj.opcode = 'math_angle';
        primitiveObj.fields = {
            NUM: {
                name: 'NUM',
                value: inputDescOrId[1]
            }
        };
        primitiveObj.topLevel = false;
        break;
    }
    case COLOR_PICKER_PRIMITIVE: {
        primitiveObj.opcode = 'colour_picker';
        primitiveObj.fields = {
            COLOUR: {
                name: 'COLOUR',
                value: inputDescOrId[1]
            }
        };
        primitiveObj.topLevel = false;
        break;
    }
    case TEXT_PRIMITIVE: {
        primitiveObj.opcode = 'text';
        primitiveObj.fields = {
            TEXT: {
                name: 'TEXT',
                value: inputDescOrId[1]
            }
        };
        primitiveObj.topLevel = false;
        break;
    }
    case BROADCAST_PRIMITIVE: {
        primitiveObj.opcode = 'event_broadcast_menu';
        primitiveObj.fields = {
            BROADCAST_OPTION: {
                name: 'BROADCAST_OPTION',
                value: inputDescOrId[1],
                id: inputDescOrId[2],
                variableType: Variable.BROADCAST_MESSAGE_TYPE
            }
        };
        primitiveObj.topLevel = false;
        break;
    }
    case VAR_PRIMITIVE: {
        primitiveObj.opcode = 'data_variable';
        primitiveObj.fields = {
            VARIABLE: {
                name: 'VARIABLE',
                value: inputDescOrId[1],
                id: inputDescOrId[2],
                variableType: Variable.SCALAR_TYPE
            }
        };
        if (inputDescOrId.length === 5 || inputDescOrId.length === 6) {
            primitiveObj.topLevel = true;
            primitiveObj.x = inputDescOrId[3];
            primitiveObj.y = inputDescOrId[4];
        }
        if (inputDescOrId.length === 4) {
            primitiveObj.id = inputDescOrId[3] || newId;
        } else if (inputDescOrId.length === 6) {
            primitiveObj.id = inputDescOrId[5] || newId;
        }
        break;
    }
    case LIST_PRIMITIVE: {
        primitiveObj.opcode = 'data_listcontents';
        primitiveObj.fields = {
            LIST: {
                name: 'LIST',
                value: inputDescOrId[1],
                id: inputDescOrId[2],
                variableType: Variable.LIST_TYPE
            }
        };
        if (inputDescOrId.length === 5 || inputDescOrId.length === 6) {
            primitiveObj.topLevel = true;
            primitiveObj.x = inputDescOrId[3];
            primitiveObj.y = inputDescOrId[4];
        }
        if (inputDescOrId.length === 4) {
            primitiveObj.id = inputDescOrId[3];
        }
        if (inputDescOrId.length === 6) {
            primitiveObj.id = inputDescOrId[5];
        }
        break;
    }
    default: {
        log.error(`Found unknown primitive type during deserialization: ${JSON.stringify(inputDescOrId)}`);
        return null;
    }
    }

    blocks[primitiveObj.id] = primitiveObj;

    return primitiveObj.id;
};

/**
 * Deserialize the given block inputs.
 * @param {object} inputs The inputs to deserialize.
 * @param {string} parentId The block id of the parent block
 * @param {object} blocks The object representing the entire set of blocks currently
 * in the process of getting deserialized.
 * @return {object} The deserialized and uncompressed inputs.
 */
const deserializeInputs = function (inputs, parentId, blocks) {
    // Explicitly not using Object.create(null) here
    // because we call prototype functions later in the vm
    const obj = {};
    for (const inputName in inputs) {
        if (!hasOwnProperty.call(inputs, inputName)) continue;
        const inputDescArr = inputs[inputName];
        // If this block has already been deserialized (it's not an array) skip it
        if (!Array.isArray(inputDescArr)) continue;
        let block = null;
        let shadow = null;
        const blockShadowInfo = inputDescArr[0];
        if (blockShadowInfo === INPUT_SAME_BLOCK_SHADOW) {
            // block and shadow are the same id, and only one is provided
            block = shadow = deserializeInputDesc(inputDescArr[1], parentId, true, blocks);
        } else if (blockShadowInfo === INPUT_BLOCK_NO_SHADOW) {
            block = deserializeInputDesc(inputDescArr[1], parentId, false, blocks);
        } else { // assume INPUT_DIFF_BLOCK_SHADOW
            block = deserializeInputDesc(inputDescArr[1], parentId, false, blocks);
            shadow = deserializeInputDesc(inputDescArr[2], parentId, true, blocks);
        }
        obj[inputName] = {
            name: inputName,
            block: block,
            shadow: shadow
        };
    }
    return obj;
};

/**
 * Deserialize the given block fields.
 * @param {object} fields The fields to be deserialized
 * @return {object} The deserialized and uncompressed block fields.
 */
const deserializeFields = function (fields) {
    // Explicitly not using Object.create(null) here
    // because we call prototype functions later in the vm
    const obj = {};
    for (const fieldName in fields) {
        if (!hasOwnProperty.call(fields, fieldName)) continue;
        const fieldDescArr = fields[fieldName];
        // If this block has already been deserialized (it's not an array) skip it
        if (!Array.isArray(fieldDescArr)) continue;
        obj[fieldName] = {
            name: fieldName,
            value: fieldDescArr[0]
        };
        if (fieldDescArr.length > 1) {
            obj[fieldName].id = fieldDescArr[1];
        }
        if (fieldName === 'BROADCAST_OPTION') {
            obj[fieldName].variableType = Variable.BROADCAST_MESSAGE_TYPE;
        } else if (fieldName === 'VARIABLE') {
            obj[fieldName].variableType = Variable.SCALAR_TYPE;
        } else if (fieldName === 'LIST') {
            obj[fieldName].variableType = Variable.LIST_TYPE;
        }
    }
    return obj;
};

/**
 * Covnert serialized INPUT and FIELD primitives back to hydrated block templates.
 * Should be able to deserialize a format that has already been deserialized.  The only
 * "east" path to adding new targets/code requires going through deserialize, so it should
 * work with pre-parsed deserialized blocks.
 *
 * @param {object} blocks Serialized SB3 "blocks" property of a target. Will be mutated.
 * @return {object} input is modified and returned
 */
/**
 * 应该是文本框、却存成了数字框的格子。编辑器右键「将变量增加」换成「设为」时曾把数字框
 * 原样搬过去（已修，见 gandi-gui-3.0 的 replaceMenu.ts），存下来的作品里那一格只能填数字、
 * 清空变回 0。读进来就改回文本框，值原样保留（运行时两种影子读出来都是同一个字符串）。
 */
const TEXT_SHADOW_INPUTS = {
    data_setvariableto: 'VALUE'
};

/**
 * @param {string} opcode 所在积木的 opcode。
 * @param {string} inputName 输入名。
 * @param {object} input 反序列化后的输入。
 * @param {object} blocks 整张积木表。
 */
const repairTextShadow = function (opcode, inputName, input, blocks) {
    if (TEXT_SHADOW_INPUTS[opcode] !== inputName || !input.shadow) return;
    const shadow = blocks[input.shadow];
    if (!shadow || shadow.opcode !== 'math_number' || !shadow.fields || !shadow.fields.NUM) return;
    const value = shadow.fields.NUM.value;
    shadow.opcode = 'text';
    shadow.fields = {TEXT: {name: 'TEXT', value: value === null || typeof value === 'undefined' ? '' : String(value)}};
};

const deserializeBlocks = function (blocks) {
    /*
     * 先把降级过的嵌套积木收回紧凑形态，再往下反序列化。
     *
     * 必须在最前面：它要顺着 inputs 里的 `[2, 'id']` 走整条链，而下面那个循环会
     * 把 primitive 从数组展开成对象、把 id 从字典键搬进对象里，走过之后形状就
     * 不是这个样子了。
     *
     * 收不回来（链被人在原版编辑器里动过、或者根本就是手搭的嵌套）就原样留着，
     * 显示成一串原版连接积木 —— 语义一样，只是不紧凑。
     */
    restoreBlocks(blocks);
    for (const blockId in blocks) {
        if (!Object.prototype.hasOwnProperty.call(blocks, blockId)) {
            continue;
        }
        const block = blocks[blockId];
        if (Array.isArray(block)) {
            // this is one of the primitives
            // delete the old entry in object.blocks and replace it w/the
            // deserialized object
            delete blocks[blockId];
            deserializeInputDesc(block, null, false, blocks, blockId);
            continue;
        }
        block.id = blockId; // add id back to block since it wasn't serialized

        // - compatible with tw procedures_return
        // testing purposes for now
        // TODO: compatibility with whole tw return procedures
        if (block.opcode === 'procedures_return' && Object.hasOwnProperty.call(block.inputs, 'VALUE')) {
            block.inputs['RETURN'] = block.inputs['VALUE'];
            delete block.inputs['VALUE'];
        }
        if (block.opcode === 'procedures_call' && block.mutation.return) {
            block.opcode = 'procedures_call_with_return';
        }
        // - END compatible with tw procedures_return
        block.inputs = deserializeInputs(block.inputs, blockId, blocks);
        block.fields = deserializeFields(block.fields);
    }
    /*
     * 被盖住的影子只能是真的影子块。手改、程序生成的作品里这一格可能指向不存在的
     * 块，或者一块普通积木（往往还插在别处）。运行时不读这一格，编辑器却会把它当积木
     * 再写一遍，所以读进来就摘掉。必须等上面的循环走完：primitive 这时才展开成块。
     */
    for (const blockId in blocks) {
        if (!Object.prototype.hasOwnProperty.call(blocks, blockId)) continue;
        const inputs = blocks[blockId].inputs;
        for (const inputName in inputs) {
            if (!Object.prototype.hasOwnProperty.call(inputs, inputName)) continue;
            const input = inputs[inputName];
            if (input.shadow && input.shadow !== input.block) {
                const shadow = blocks[input.shadow];
                if (!shadow || !shadow.shadow) input.shadow = null;
            }
            repairTextShadow(blocks[blockId].opcode, inputName, input, blocks);
        }
    }
    return blocks;
};

/**
 * Parse the assets of a single "Scratch object" and load them. This
 * preprocesses objects to support loading the data for those assets over a
 * network while the objects are further processed into Blocks, Sprites, and a
 * list of needed Extensions.
 * @param {!object} object From-JSON "Scratch object:" sprite, stage, watcher.
 * @param {!Runtime} runtime Runtime object to load all structures into.
 * @param {JSZip} zip Sb3 file describing this project (to load assets from)
 * @return {?{costumePromises:Array.<Promise>,soundPromises:Array.<Promise>,soundBank:SoundBank}}
 * Object of arrays of promises for asset objects used in Sprites. As well as a
 * SoundBank for the sound assets. null for unsupported objects.
 */
const parseScratchAssets = function (object, runtime, zip) {
    if (!Object.prototype.hasOwnProperty.call(object, 'name')) {
        // Watcher/monitor - skip this object until those are implemented in VM.
        // @todo
        return Promise.resolve(null);
    }

    const assets = {
        costumePromises: null,
        soundPromises: null,
        soundBank: runtime.audioEngine && runtime.audioEngine.createBank()
    };

    // Costumes from JSON.
    assets.costumePromises = (object.costumes || []).map(costumeSource => {
        // @todo: Make sure all the relevant metadata is being pulled out.
        const costume = {
            // costumeSource only has an asset if an image is being uploaded as
            // a sprite
            id: costumeSource.id || uid(),
            asset: costumeSource.asset,
            assetId: costumeSource.assetId,
            skinId: null,
            name: costumeSource.name,
            bitmapResolution: costumeSource.bitmapResolution,
            rotationCenterX: costumeSource.rotationCenterX,
            rotationCenterY: costumeSource.rotationCenterY
        };
        // 资源库条目引用照抄，没有就不写这个键（不写 null）：装载完重建时按 md5 补上
        if (typeof costumeSource.libraryId === 'string') costume.libraryId = costumeSource.libraryId;
        if (typeof costumeSource.folder === 'string' && normalizePath(costumeSource.folder)) {
            costume.folder = normalizePath(costumeSource.folder);
        }
        const dataFormat =
            costumeSource.dataFormat ||
            (costumeSource.assetType && costumeSource.assetType.runtimeFormat) || // older format
            'png'; // if all else fails, guess that it might be a PNG
        const costumeMd5Ext = Object.prototype.hasOwnProperty.call(costumeSource, 'md5ext') ?
            costumeSource.md5ext : `${costumeSource.assetId}.${dataFormat}`;
        costume.md5 = costumeMd5Ext;
        costume.dataFormat = dataFormat;
        // deserializeCostume should be called on the costume object we're
        // creating above instead of the source costume object, because this way
        // we're always loading the 'sb3' representation of the costume
        // any translation that needs to happen will happen in the process
        // of building up the costume object into an sb3 format
        return runtime.wrapAssetRequest(() => deserializeCostume(costume, runtime, zip)
            .then(() => loadCostume(costumeMd5Ext, costume, runtime)));
        // Only attempt to load the costume after the deserialization
        // process has been completed
    });
    // Sounds from JSON
    assets.soundPromises = (object.sounds || []).map(soundSource => {
        const sound = {
            id: soundSource.id || uid(),
            assetId: soundSource.assetId,
            format: soundSource.format,
            rate: soundSource.rate,
            sampleCount: soundSource.sampleCount,
            name: soundSource.name,
            // TODO we eventually want this property to be called md5ext,
            // but there are many things relying on this particular name at the
            // moment, so this translation is very important
            md5: soundSource.md5ext,
            dataFormat: soundSource.dataFormat,
            data: null
        };
        if (typeof soundSource.libraryId === 'string') sound.libraryId = soundSource.libraryId;
        if (typeof soundSource.folder === 'string' && normalizePath(soundSource.folder)) {
            sound.folder = normalizePath(soundSource.folder);
        }
        if (Array.isArray(soundSource.tags)) {
            const tags = soundSource.tags.filter(tag => typeof tag === 'string' && tag.trim());
            if (tags.length) sound.tags = tags;
        }
        // deserializeSound should be called on the sound object we're
        // creating above instead of the source sound object, because this way
        // we're always loading the 'sb3' representation of the costume
        // any translation that needs to happen will happen in the process
        // of building up the costume object into an sb3 format
        return runtime.wrapAssetRequest(() => deserializeSound(sound, runtime, zip)
            .then(() => loadSound(sound, runtime, assets.soundBank)));
        // Only attempt to load the sound after the deserialization
        // process has been completed.
    });
    return assets;
};

const parseGandiAssets = function (object, runtime, zip) {
    if (!object || !Array.isArray(object.assets)) {
        return [];
    }
    // Gandi assets from JSON
    return object.assets.map(gandiAssetSource => {
        const gandiAsset = {
            asset: null,
            id: gandiAssetSource.id || uid(),
            assetId: gandiAssetSource.assetId,
            name: gandiAssetSource.name,
            md5: gandiAssetSource.md5ext,
            dataFormat: gandiAssetSource.dataFormat,
            // 老作品没有这两个字段，就是根目录的文件。
            owner: gandiAssetSource.owner || '',
            folder: gandiAssetSource.folder || ''
        };
        return loadGandiAsset(gandiAssetSource.md5ext, gandiAsset, runtime, zip);
    });
};

/**
 * Parse a single "Scratch object" and create all its in-memory VM objects.
 * @param {!object} object From-JSON "Scratch object:" sprite, stage, watcher.
 * @param {!Runtime} runtime Runtime object to load all structures into.
 * @param {ImportedExtensionsInfo} extensions - (in/out) parsed extension information will be stored here.
 * @param {JSZip} zip Sb3 file describing this project (to load assets from)
 * @param {object} assets - Promises for assets of this scratch object grouped
 *   into costumes and sounds
 * @return {!Promise.<Target>} Promise for the target created (stage or sprite), or null for unsupported objects.
 */
const parseScratchObject = function (object, runtime, extensions, zip, assets, options = {}) {
    options.guard?.();
    if (!Object.prototype.hasOwnProperty.call(object, 'name')) {
        // Watcher/monitor - skip this object until those are implemented in VM.
        // @todo
        return Promise.resolve(null);
    }
    // Assembly-only targets have no extension opcode to reveal these dependencies.
    // Accumulate IDs for the ordinary approved loader; never execute extensions here.
    addRigExtensionDependencies(object, extensions.extensionIDs);
    // Blocks container for this object.
    const blocks = new Blocks(runtime, false);

    const frames = new Frames(runtime);

    // @todo: For now, load all Scratch objects (stage/sprites) as a Sprite.
    const sprite = new Sprite(blocks, runtime, frames);

    // Sprite/stage name from JSON.
    if (Object.prototype.hasOwnProperty.call(object, 'name')) {
        sprite.name = object.name;
    }
    if (Object.prototype.hasOwnProperty.call(object, 'id')) {
        sprite.id = object.id;
    }

    if (Object.prototype.hasOwnProperty.call(object, 'blocks')) {
        deserializeBlocks(object.blocks);
        // Take a second pass to create objects and add extensions
        for (const blockId in object.blocks) {
            if (!Object.prototype.hasOwnProperty.call(object.blocks, blockId)) continue;
            const blockJSON = object.blocks[blockId];
            blocks.createBlock(blockJSON);

            // If the block is from an extension, record it.
            const extensionID = getExtensionIdForOpcode(blockJSON.opcode);
            if (extensionID) {
                extensions.extensionIDs.add(extensionID);
            }
        }
    }

    /*
     * The sprite's files, if this project was saved by an editor that keeps
     * them.  Saving spread the files out across the canvas so that Scratch
     * shows them apart; that spread is taken off here, so each file starts at
     * its own origin again, and any script that has turned up without a file
     * -- added in Scratch since this was last opened here -- is filed by where
     * it was left.  A project that has never seen this editor has no record,
     * and nothing happens.
     */
    const codeFilesRecord = (object.gandi && object.gandi.codeFiles) ?
        normalizeCodeFiles(object.gandi.codeFiles) : null;

    // 文件夹：角色自己放在哪、它自己有哪些文件夹（含空的）
    if (object.gandi && typeof object.gandi === 'object') {
        sprite.folder = normalizePath(object.gandi.folder);
        sprite.folders = normalizeFolders(object.gandi.folders);
        sprite.autoFolders = normalizeAutoFolders(object.gandi.autoFolders);
        sprite.order = normalizeOrder(object.gandi.order);
        sprite.folderStyles = normalizeFolderStyles(object.gandi.folderStyles);
    }

    // Costumes from JSON.
    const {costumePromises} = assets;
    // Sounds from JSON
    const {soundBank, soundPromises} = assets;
    // Create the first clone, and load its run-state from JSON.
    const target = sprite.createClone(object.isStage ? StageLayering.BACKGROUND_LAYER : StageLayering.SPRITE_LAYER,
        {detached: !!options.detached});

    // The target id is only set for original sprites, not clones.
    if (object.hasOwnProperty('id')) {
        delete sprite.id;
    }
    // Load target properties from JSON.
    if (Object.prototype.hasOwnProperty.call(object, 'tempo')) {
        target.tempo = object.tempo;
    }
    if (Object.prototype.hasOwnProperty.call(object, 'volume')) {
        target.volume = object.volume;
    }
    if (Object.prototype.hasOwnProperty.call(object, 'videoTransparency')) {
        target.videoTransparency = object.videoTransparency;
    }
    if (Object.prototype.hasOwnProperty.call(object, 'videoState')) {
        target.videoState = object.videoState;
    }
    if (Object.prototype.hasOwnProperty.call(object, 'textToSpeechLanguage')) {
        target.textToSpeechLanguage = object.textToSpeechLanguage;
    }
    if (Object.prototype.hasOwnProperty.call(object, 'frames')) {
        for (const frameId in object.frames) {
            const frameJSON = object.frames[frameId];
            target.createFrame(frameJSON);
        }
    }
    if (Object.prototype.hasOwnProperty.call(object, 'variables')) {
        for (const varId in object.variables) {
            const variable = object.variables[varId];
            // A variable is a cloud variable if:
            // - the project says it's a cloud variable, and
            // - it's a stage variable, and
            // - the runtime can support another cloud variable
            const isCloud = (variable.length === 3) && variable[2] &&
                object.isStage && runtime.canAddCloudVariable();
            const newVariable = new Variable(
                varId, // var id is the index of the variable desc array in the variables obj
                variable[0], // name of the variable
                Variable.SCALAR_TYPE, // type of the variable
                isCloud,
                target.id
            );
            if (isCloud) runtime.addCloudVariable();
            newVariable.value = variable[1];
            target.variables[newVariable.id] = newVariable;
        }
    }
    if (Object.prototype.hasOwnProperty.call(object, 'lists')) {
        for (const listId in object.lists) {
            const list = object.lists[listId];
            const isCloud = (list.length === 3) && list[2] &&
                object.isStage && runtime.canAddCloudVariable();
            const newList = new Variable(
                listId,
                list[0],
                Variable.LIST_TYPE,
                isCloud,
                target.id
            );
            if (isCloud) runtime.addCloudVariable();
            newList.value = list[1];
            target.variables[newList.id] = newList;
        }
    }
    if (Object.prototype.hasOwnProperty.call(object, 'broadcasts')) {
        for (const broadcastId in object.broadcasts) {
            const broadcast = object.broadcasts[broadcastId];
            const newBroadcast = new Variable(
                broadcastId,
                broadcast,
                Variable.BROADCAST_MESSAGE_TYPE,
                false,
                target.id
            );
            // no need to explicitly set the value, variable constructor
            // sets the value to the same as the name for broadcast msgs
            target.variables[newBroadcast.id] = newBroadcast;
        }
    }
    if (Object.prototype.hasOwnProperty.call(object, 'extractProperties')) {
        target.extractProperties = object.extractProperties;
    }
    if (Object.prototype.hasOwnProperty.call(object, 'comments')) {
        for (const commentId in object.comments) {
            const comment = object.comments[commentId];
            const newComment = new Comment(
                commentId,
                // text has a length limit, so anything extra got saved in extraText
                comment.text + (typeof comment.extraText === 'string' ? comment.extraText : ''),
                comment.x,
                comment.y,
                comment.width,
                comment.height,
                comment.minimized
            );
            if (comment.blockId) {
                newComment.blockId = comment.blockId;
            }
            target.comments[newComment.id] = newComment;
            if (comment.text && comment.text.includes('不要删除')) {
                target.extractProperties.lockDeleteAbility = true;
            }
        }
    }

    /*
     * The layout comes off once everything it touched is here.
     *
     * Saving spread the sprite's pages across the canvas so that Scratch shows
     * them apart; taking that off puts each page back at its own origin.  It
     * happens now rather than with the blocks because comments are laid out
     * with the page they sit on, and they have only just been made.
     */
    if (codeFilesRecord) {
        sprite.codeFiles = stripLayout(codeFilesRecord, blocks, target.comments);
        // 框存出去时跟着它那一页挪过（见 serializeTarget），同样减回来。没标记的是
        // 改之前存的，框本来就没挪。
        const frames = target.frames && target.frames._frames;
        if (object.gandi.codeFiles.framesLaidOut === true && frames) {
            for (const frameId in frames) {
                if (!Object.prototype.hasOwnProperty.call(frames, frameId)) continue;
                const fileId = fileOfFrame(sprite.codeFiles, blocks, frameId, frames[frameId]);
                const file = sprite.codeFiles.files.find(candidate => candidate.id === fileId);
                if (file && file.x) {
                    frames[frameId].x = (Number(frames[frameId].x) || 0) - file.x;
                }
            }
        }
    }
    if (Object.prototype.hasOwnProperty.call(object, 'x')) {
        target.x = object.x;
    }
    if (Object.prototype.hasOwnProperty.call(object, 'y')) {
        target.y = object.y;
    }
    if (Object.prototype.hasOwnProperty.call(object, 'direction')) {
        // Sometimes the direction can be outside of the range: LLK/scratch-gui#5806
        // wrapClamp it (like we do on RenderedTarget.setDirection)
        target.direction = MathUtil.wrapClamp(object.direction, -179, 180);
    }
    const gandiExtra = object.gandi || {};
    const isPair = v => Array.isArray(v) && v.length === 2 &&
        typeof v[0] === 'number' && typeof v[1] === 'number' && isFinite(v[0]) && isFinite(v[1]);
    if (isPair(gandiExtra.stretch)) {
        // 先于 size：size 的 setter 会把拉伸乘进 size2d
        target._stretch = [gandiExtra.stretch[0], gandiExtra.stretch[1]];
    }
    if (isPair(gandiExtra.rotationCenterOffset)) {
        target.rotationCenterOffset = [gandiExtra.rotationCenterOffset[0], gandiExtra.rotationCenterOffset[1]];
    }
    if (gandiExtra.bubbleStyle && typeof gandiExtra.bubbleStyle === 'object') {
        target.bubbleStyle = Object.assign({}, gandiExtra.bubbleStyle);
    }
    if (gandiExtra.tilemap && typeof gandiExtra.tilemap === 'object' && runtime.tilemaps) {
        // 图块集的图是这个角色的造型，造型装完之后管理器会自己去解
        runtime.tilemaps.deserializeTarget(target, gandiExtra.tilemap);
    }
    if (Object.prototype.hasOwnProperty.call(object, 'size')) {
        target.size = object.size;
    } else if (isPair(gandiExtra.stretch)) {
        target.size = target._size;
    }
    if (Object.prototype.hasOwnProperty.call(object, 'visible')) {
        target.visible = object.visible;
    }
    if (Object.prototype.hasOwnProperty.call(object, 'currentCostume')) {
        // 零造型时上界是 -1，下标要留在 0
        target.currentCostume = Math.max(0, MathUtil.clamp(object.currentCostume, 0, object.costumes.length - 1));
    }
    if (Object.prototype.hasOwnProperty.call(object, 'rotationStyle')) {
        target.rotationStyle = object.rotationStyle;
    }
    if (Object.prototype.hasOwnProperty.call(object, 'interpolationMode')) {
        // 角色自己明说过，就不再跟着文件夹走
        target.interpolationSetting = object.interpolationMode;
    }
    if (Object.prototype.hasOwnProperty.call(object, 'interpolationTolerance')) {
        target.interpolationToleranceSetting = object.interpolationTolerance;
    }
    if (Object.prototype.hasOwnProperty.call(object, 'isStage')) {
        target.isStage = object.isStage;
    }
    if (Object.prototype.hasOwnProperty.call(object, 'targetPaneOrder')) {
        // Temporarily store the 'targetPaneOrder' property
        // so that we can correctly order sprites in the target pane.
        // This will be deleted after we are done parsing and ordering the targets list.
        target.targetPaneOrder = object.targetPaneOrder;
    }
    if (Object.prototype.hasOwnProperty.call(object, 'draggable')) {
        target.draggable = object.draggable;
    }
    if (Object.prototype.hasOwnProperty.call(object, 'extensionStorage')) {
        target.extensionStorage = object.extensionStorage;
    }
    /*
     * 跨场景角色的场景名单。和 layerOrder 一个套路：先原样挂成临时字段，
     * SceneManager.initAfterLoad 兑现（丢掉指向已不存在场景的 id）之后 delete 掉。
     * 这里不判有效性 —— 此刻场景记录还没建起来，没法判。
     */
    if (!object.isStage && Object.prototype.hasOwnProperty.call(object, 'scenes')) {
        target.sceneSetJson = object.scenes;
    }
    Promise.all(costumePromises).then(costumes => {
        // 造型名在一个角色里必须唯一（运行时按名字查找），sprite.costumes 的 setter 会给重名的
        // 自动加序号。2.0 允许不同文件夹里同名，这里把被改名的数量记到 runtime，由编辑器提示用户。
        const before = costumes.map(c => c.name);
        sprite.costumes = costumes;
        const renamed = costumes.reduce((n, c, i) => n + (c.name !== before[i] ? 1 : 0), 0);
        if (renamed > 0 && runtime) runtime.autoRenamedAssets = (runtime.autoRenamedAssets || 0) + renamed;
    });
    Promise.all(soundPromises).then(sounds => {
        sprite.sounds = sounds;
        // Make sure if soundBank is undefined, sprite.soundBank is then null.
        sprite.soundBank = soundBank || null;
    });
    return Promise.all(costumePromises.concat(soundPromises)).then(() => target);
};

const deserializeMonitor = function (monitorData, runtime, targets, extensions) {
    // Monitors position is always stored as position from top-left corner in 480x360 stage.
    const xOffset = (runtime.stageWidth - 480) / 2;
    const yOffset = (runtime.stageHeight - 360) / 2;
    monitorData.x += xOffset;
    monitorData.y += yOffset;
    monitorData.x = MathUtil.clamp(monitorData.x, 0, runtime.stageWidth);
    monitorData.y = MathUtil.clamp(monitorData.y, 0, runtime.stageHeight);

    // If the serialized monitor has spriteName defined, look up the sprite
    // by name in the given list of targets and update the monitor's targetId
    // to match the sprite's id.
    if (monitorData.spriteName && !targets.some(target => target.id === monitorData.targetId)) {
        const filteredTargets = targets.filter(t => t.sprite.name === monitorData.spriteName);
        if (filteredTargets && filteredTargets.length > 0) {
            monitorData.targetId = filteredTargets[0].id;
        } else {
            log.warn(`Tried to deserialize sprite specific monitor ${monitorData.opcode} but could not find sprite ${monitorData.spriteName}.`);
        }
    }
    // If a variable or list monitor cannot be found in the corresponding sprite, it should not be created.
    // Otherwise, it will result in the automatic creation of variables that shouldn't be created.
    if (monitorData.opcode === 'data_variable' || monitorData.opcode === 'data_listcontents') {
        const target = monitorData.targetId ?
            targets.find(t => t.id === monitorData.targetId) :
            targets.find(t => t.isStage);
        if (!target) {
            // 找不到归属的监视器（角色已不在、或场景 JSON 里 targetId 指向别处）丢掉，不能让整个作品打不开
            log.warn(`Tried to deserialize monitor ${monitorData.opcode} but could not find its target.`);
            return;
        }
        const saveId = StringUtil.replaceUnsafeChars(monitorData.id);
        if (!Object.hasOwnProperty.call(target.variables, saveId)) {
            log.warn(`Tried to deserialize sprite specific monitor ${monitorData.opcode} but could not find variable ${monitorData.id}.`);
            return;
        }
    }

    // Get information about this monitor, if it exists, given the monitor's opcode.
    // This will be undefined for extension blocks
    const monitorBlockInfo = runtime.monitorBlockInfo[monitorData.opcode];

    // Due to a bug (see https://github.com/scratchfoundation/scratch-vm/pull/2322), renamed list monitors may have been serialized
    // with an outdated/incorrect LIST parameter. Fix it up to use the current name of the actual corresponding list.
    if (monitorData.opcode === 'data_listcontents') {
        const listTarget = monitorData.targetId ?
            targets.find(t => t.id === monitorData.targetId) :
            targets.find(t => t.isStage);
        if (
            listTarget &&
            Object.prototype.hasOwnProperty.call(listTarget.variables, monitorData.id)
        ) {
            monitorData.params.LIST = listTarget.variables[monitorData.id].name;
        }
    }

    // Convert the serialized monitorData params into the block fields structure
    const fields = {};
    for (const paramKey in monitorData.params) {
        const field = {
            name: paramKey,
            value: monitorData.params[paramKey]
        };
        fields[paramKey] = field;
    }

    // Variables, lists, and non-sprite-specific monitors, including any extension
    // monitors should already have the correct monitor ID serialized in the monitorData,
    // find the correct id for all other monitors.
    if (monitorData.opcode !== 'data_variable' && monitorData.opcode !== 'data_listcontents' &&
        monitorBlockInfo && monitorBlockInfo.isSpriteSpecific) {
        monitorData.id = monitorBlockInfo.getId(
            monitorData.targetId, fields);
    } else {
        // Replace unsafe characters in monitor ID, if there are any.
        // These would have come from projects that were originally 2.0 projects
        // that had unsafe characters in the variable name (and then the name was
        // used as part of the variable ID when importing the project).
        monitorData.id = StringUtil.replaceUnsafeChars(monitorData.id);
    }

    // If the runtime already has a monitor block for this monitor's id,
    // update the existing block with the relevant monitor information.
    const existingMonitorBlock = runtime.monitorBlocks._blocks[monitorData.id];
    if (existingMonitorBlock) {
        // A monitor block already exists if the toolbox has been loaded and
        // the monitor block is not target specific (because the block gets recycled).
        existingMonitorBlock.isMonitored = monitorData.visible;
        existingMonitorBlock.targetId = monitorData.targetId;
    } else {
        // If a monitor block doesn't already exist for this monitor,
        // construct a monitor block to add to the monitor blocks container
        const monitorBlock = {
            id: monitorData.id,
            opcode: monitorData.opcode,
            inputs: {}, // Assuming that monitor blocks don't have droppable fields
            fields: fields,
            topLevel: true,
            next: null,
            parent: null,
            shadow: false,
            x: 0,
            y: 0,
            isMonitored: monitorData.visible,
            targetId: monitorData.targetId
        };

        // Variables and lists have additional properties
        // stored in their fields, update this info in the
        // monitor block fields
        if (monitorData.opcode === 'data_variable') {
            const field = monitorBlock.fields.VARIABLE;
            field.id = monitorData.id;
            field.variableType = Variable.SCALAR_TYPE;
        } else if (monitorData.opcode === 'data_listcontents') {
            const field = monitorBlock.fields.LIST;
            field.id = monitorData.id;
            field.variableType = Variable.LIST_TYPE;
        }

        runtime.monitorBlocks.createBlock(monitorBlock);

        // If the block is from an extension, record it.
        const extensionID = getExtensionIdForOpcode(monitorBlock.opcode);
        if (extensionID) {
            extensions.extensionIDs.add(extensionID);
        }
    }
    // Do not trigger emitMonitorsChanged by serializing the new monitor
    runtime.requestAddMonitor(MonitorRecord(monitorData), true);
};

// Replace variable IDs throughout the project with
// xml-safe versions.
// This is to fix up projects imported from 2.0 where xml-unsafe names
// were getting added to the variable ids.
const replaceUnsafeCharsInVariableIds = function (targets) {
    const allVarRefs = VariableUtil.getAllVarRefsForTargets(targets, true);
    // Re-id the variables in the actual targets
    targets.forEach(t => {
        Object.keys(t.variables).forEach(id => {
            const newId = StringUtil.replaceUnsafeChars(id);
            if (newId === id) return;
            t.variables[id].id = newId;
            t.variables[newId] = t.variables[id];
            delete t.variables[id];
        });
    });

    // Replace the IDs in the blocks refrencing variables or lists
    for (const id in allVarRefs) {
        const newId = StringUtil.replaceUnsafeChars(id);
        if (id === newId) continue; // ID was already safe, skip
        // We're calling this on the stage target because we need a
        // target to call on but this shouldn't matter because we're passing
        // in all the varRefs we want to operate on
        VariableUtil.updateVariableIdentifiers(allVarRefs[id], newId);
    }
    return targets;
};

/**
 * @param {object} json
 * @param {Runtime} runtime
 * @returns {void|Promise<void>} Resolves when the user has acknowledged any compatibilities, if any exist.
 */
const checkPlatformCompatibility = (json, runtime) => {
    if (!json.meta || !json.meta.platform) {
        return;
    }

    const projectPlatform = json.meta.platform.name;
    if (projectPlatform === runtime.platform.name) {
        return;
    }

    let pending = runtime.listenerCount(Runtime.PLATFORM_MISMATCH);
    if (pending === 0) {
        return;
    }

    return new Promise(resolve => {
        runtime.emit(Runtime.PLATFORM_MISMATCH, json.meta.platform, () => {
            pending--;
            if (pending === 0) {
                resolve();
            }
        });
    });
};

/**
 * Parses the gandi object and updates the runtime, assets, and extensions accordingly.
 * @param {Object} object - The gandi object to parse.
 * @param {Object} runtime - Runtime object to load all structures into.
 * @param {Object} gandiAssetsPromises - Promises for assets of this scratch object grouped
 *   into gandiAssets.
 * @param {Object} extensions - (in/out) parsed extension information will be stored here.
 * @returns {Promise<Gandi?>} A promise that resolves once the gandi assets have been loaded and processed
 *   with current runtime.gandi.
 */
const parseGandiObject = (object, runtime, gandiAssetsPromises, extensions) => {
    // RESET GANDI OBJECT WHEN LOADING PROJECTS WITHOUT GANDI OBJECT
    if (!object) {
        return Promise.resolve(null);
    }
    if (Array.isArray(object.assets)) {
        // find extension need to load
        object.assets.forEach(asset => {
            if (asset.dataFormat === 'py') {
                // py and json file need GandiPython extension to run
                extensions.extensionIDs.add('GandiPython');
            }
        });
    }
    if (object.wildExtensions) {
        Object.values(object.wildExtensions).forEach(extension => {
            extensions.extensionIDs.add(extension.id);
        });
    }

    return Promise.all(gandiAssetsPromises).then(gandiAssets => {
        object.assets = gandiAssets;
        return object;
    });
};

/**
 * 把一整个作品的 project.json 拆成要导入的几个场景，读之前做和打开作品（`deserialize`）一样的就地整理：
 * 引擎扩展旧 id 换新、老作品名字里的文件夹前缀拆开。多场景作品每个场景都带（入口场景在第一个）。
 * @param {object} json 校验过的 project.json（会被就地改）
 * @returns {Array.<{name: ?string, targets: Array.<object>}>} 场景名（入口场景是 null）与它的 targets
 */
const prepareProjectForScenes = function (json) {
    renameLegacyEngineIds(json);
    migrateLegacyFolders(json, {isSingleSprite: false});
    const parts = [];
    const top = Array.isArray(json.targets) ? json.targets : [];
    if (top.some(target => target && target.isStage)) parts.push({name: null, targets: top});
    (Array.isArray(json.scenes) ? json.scenes : []).forEach(scene => {
        if (!scene || !Array.isArray(scene.targets)) return;
        if (!scene.targets.some(target => target && target.isStage)) return;
        parts.push({name: typeof scene.name === 'string' ? scene.name : null, targets: scene.targets});
    });
    // 入口场景在 scenes 里只是一个没有 targets 的名字：把名字补给第一份
    if (parts.length > 0 && parts[0].name === null && Array.isArray(json.scenes)) {
        const entry = json.scenes.find(scene => scene && !Array.isArray(scene.targets) && typeof scene.name === 'string');
        if (entry) parts[0].name = entry.name;
    }
    return parts;
};

/**
 * 把别的作品当场景导入时，它作品级的东西里要带过来的那几样：代码文件 / 数据文件（`gandi.assets`）、
 * 自带扩展的地址（`wildExtensions`）、动态菜单项。舞台尺寸、作品设置（configs）、输入、资源库条目表都是
 * 整个作品一份的，不带 —— 带了就把当前作品的覆盖掉。
 * @param {?object} gandiJson 那个作品 project.json 的 gandi 键
 * @param {Runtime} runtime 运行时
 * @param {JSZip} zip 那个 sb3
 * @returns {Promise.<?object>} 交给 `runtime.gandi.merge` 的对象；没有可带的是 null
 */
const deserializeGandiForScene = function (gandiJson, runtime, zip) {
    if (!gandiJson || typeof gandiJson !== 'object') return Promise.resolve(null);
    const picked = {
        assets: Array.isArray(gandiJson.assets) ? gandiJson.assets : [],
        wildExtensions: gandiJson.wildExtensions || null,
        dynamicMenuItems: gandiJson.dynamicMenuItems || null
    };
    if (picked.assets.length === 0 && !picked.wildExtensions && !picked.dynamicMenuItems) return Promise.resolve(null);
    // 一个文件读不出来（类型没注册、zip 里缺了）就跳过它，不能让整个场景导入失败
    const loads = picked.assets.map(source => {
        try {
            return Promise.resolve(parseGandiAssets({assets: [source]}, runtime, zip)[0]).catch(error => {
                log.warn('导入场景：文件读不出来，跳过', source && source.name, error);
                return null;
            });
        } catch (error) {
            log.warn('导入场景：文件读不出来，跳过', source && source.name, error);
            return Promise.resolve(null);
        }
    });
    return Promise.all(loads).then(assets => {
        picked.assets = assets.filter(asset => asset);
        return picked;
    });
};

/**
 * Deserialize the specified representation of a VM runtime and loads it into the provided runtime instance.
 * @param  {object} json - JSON representation of a VM runtime.
 * @param  {Runtime} runtime - Runtime instance
 * @param {JSZip} zip - Sb3 file describing this project (to load assets from)
 * @param {boolean} isSingleSprite - If true treat as single sprite, else treat as whole project
 * @param {{extraAssetTotal: number, libraryGeneration: ?number}} [options] extraAssetTotal：不在这份 JSON 里、
 *     但同一次装载还要加载的资源数（其它场景的造型和声音、资源库里没被引用的条目），计进 LOAD_ASSETS_PROGRESS 的总数；
 *     libraryGeneration：调用方 clear() 之后记下的 runtime.library.generation，不等说明等平台兼容确认期间换了作品，
 *     旧作品的条目表不能灌进新作品的库
 * @returns {Promise.<ImportedProject>} Promise that resolves to the list of targets after the project is deserialized
 */
const deserialize = async function (json, runtime, zip, isSingleSprite, options) {
    await checkPlatformCompatibility(json, runtime);
    options?.guard?.();

    // 引擎三件套的旧扩展 id（WitCat…）在一切读取之前换成新的
    renameLegacyEngineIds(json);

    // 零造型的角色存盘时补的占位造型在一切读取之前丢掉（其它场景的在 deserializeSceneTargets 里丢）
    if (isSingleSprite) stripPlaceholderCostumes(json);
    else if (Array.isArray(json.targets)) json.targets.forEach(stripPlaceholderCostumes);

    /*
     * 老作品（没有 gandi.treeVersion）：名字里的文件夹前缀拆成独立字段，脚本里按旧全名引用的地方跟着改。
     * 就地改这份 JSON，所以放在一切读取之前；出错时 JSON 原样不动，作品照样能打开。
     */
    const migration = migrateLegacyFolders(json, {isSingleSprite});
    if (!isSingleSprite) {
        runtime.treeMigrationFailed = !!migration.error;
        runtime.treeAliases = normalizeAliases(json.gandi && json.gandi.aliases);
    }

    const extensions = {
        extensionIDs: new Set(),
        extensionURLs: new Map()
    };

    // A compiled release has no blocks to read the extensions off; its program lists them
    // (release/compiled-program.js). Same rule as for blocks: only ids this VM can load are acted on.
    if (!isSingleSprite && json.gandiCompiledProgram && Array.isArray(json.gandiCompiledProgram.extensions)) {
        for (const id of json.gandiCompiledProgram.extensions) {
            if (typeof id === 'string' && id) extensions.extensionIDs.add(id);
        }
    }

    // Dormant scenes are parsed after installTargets has already loaded extensions.
    // Scan only their known stored assembly sections now, without creating targets,
    // trusting arbitrary json.extensions entries or changing the approval policy.
    if (!isSingleSprite && Array.isArray(json.scenes)) {
        for (const scene of json.scenes) {
            if (!scene || !Array.isArray(scene.targets)) continue;
            for (const target of scene.targets) addRigExtensionDependencies(target, extensions.extensionIDs);
        }
    }
    if (!isSingleSprite) addConfigExtensionDependencies(json.gandi && json.gandi.configs, extensions.extensionIDs);
    // 内置的输入扩展只认它自己的 id（和上面那句保存对称），不借这个口子装别的
    if (!isSingleSprite && Array.isArray(json.extensions) && json.extensions.includes('gandiInput')) {
        extensions.extensionIDs.add('gandiInput');
    }

    // Store the origin field (e.g. project originated at CSFirst) so that we can save it again.
    if (isSingleSprite) {
        // Sprite preparation must not overwrite project-global metadata.
    } else if (json.meta && json.meta.origin) {
        // eslint-disable-next-line require-atomic-updates
        runtime.origin = json.meta.origin;
    } else {
        // eslint-disable-next-line require-atomic-updates
        runtime.origin = null;
    }

    // Extract custom extension IDs, if they exist.
    if (json.extensionURLs) {
        for (const [id, url] of Object.entries(json.extensionURLs)) {
            extensions.extensionURLs.set(id, url);
        }
    }

    // First keep track of the current target order in the json,
    // then sort by the layer order property before parsing the targets
    // so that their corresponding render drawables can be created in
    // their layer order (e.g. back to front)
    const targetObjects = ((isSingleSprite ? [json] : json.targets) || [])
        .map((t, i) => Object.assign(t, {targetPaneOrder: i}))
        .sort((a, b) => a.layerOrder - b.layerOrder);

    const monitorObjects = isSingleSprite ? [] : (json.monitors || []);

    // Gandi: extended project.json to include global assets such as python files
    const gandiObjects = json.gandi;

    // 作品自带的舞台尺寸（gandi.stage）。先记在 runtime 上，installTargets 之后再应用 ——
    // 那时监视器已经装好，setStageSize 会把它们挪到对的位置。
    if (!isSingleSprite) {
        const st = gandiObjects && gandiObjects.stage;
        runtime.projectStageSize = st && +st.width > 0 && +st.height > 0 ?
            {width: +st.width, height: +st.height} : null;
        // 输入配置是作品级的，跟舞台尺寸一样只在装整个作品时读（导入 .sprite3 不碰它）
        if (runtime.input) runtime.input.loadProject(gandiObjects && gandiObjects.input);
    }

    // 资源库条目表要在造型开始装载之前就位（installTargets 里的 gandi.merge 太晚，而且它不认 library 键）。
    // 单个角色（.sprite3）带来的条目不进这里：跨作品的 id 只是提示，由 addSprite 之后的 adoptSprite 按 md5 对接。
    // 禁用模式下 loadTable 自己早退，JSON 里的 libraryId 原样透传
    if (!isSingleSprite && runtime.library) {
        const generation = options && typeof options.libraryGeneration === 'number' ? options.libraryGeneration : null;
        if (generation === null || generation === runtime.library.generation) {
            runtime.library.loadTable(gandiObjects && gandiObjects.library);
        }
    }

    const targetsAssetsPromises = targetObjects.map(target => parseScratchAssets(target, runtime, zip));
    const gandiAssetsPromises = parseGandiAssets(gandiObjects, runtime, zip);

    const assetsPromisesCount = targetsAssetsPromises.reduce((a, t) => (a + t.costumePromises.length + t.soundPromises.length), 0) + gandiAssetsPromises.length;
    // 其它场景的资源另外反序列化，但进度条是整个作品一条：总数先把它们算进去，进度才不会回跳
    const extraAssetTotal = (options && Number(options.extraAssetTotal)) || 0;
    if (!options?.detached) runtime.emit('LOAD_ASSETS_PROGRESS', {total: assetsPromisesCount + extraAssetTotal});

    return Promise.resolve(targetsAssetsPromises)
        // Force this promise to wait for the next loop in the js tick. Let
        // storage have some time to send off asset requests.
        .then(assets => Promise.resolve(assets))
        .then(assets => Promise.all(targetObjects.map((target, index) => parseScratchObject(target, runtime, extensions, zip, assets[index], options))))
        .then(targets => targets
            // Remove GandiGandiObjectsPromise result
            // GandiGandiObjectsPromise result is always null
            // make targets array only contain RenderTarget
            .filter(t => t !== null)
            // Re-sort targets back into original sprite-pane ordering
            .map((t, i) => {
                // Add layer order property to deserialized targets.
                // This property is used to initialize executable targets in
                // the correct order and is deleted in VM's installTargets function
                t.layerOrder = i;
                return t;
            })
            .sort((a, b) => a.targetPaneOrder - b.targetPaneOrder)
            .map(t => {
                // Delete the temporary properties used for
                // sprite pane ordering and stage layer ordering
                delete t.targetPaneOrder;
                // .sprite3 导入的角色永远是单场景角色：那份 JSON 里的名单指的是别的作品的场景 id
                if (isSingleSprite) delete t.sceneSetJson;
                return t;
            }))
        .then(targets => replaceUnsafeCharsInVariableIds(targets))
        .then(targets => {
            monitorObjects.map(monitorDesc => deserializeMonitor(monitorDesc, runtime, targets, extensions));
            options?.guard?.();
            if (!isSingleSprite && Object.prototype.hasOwnProperty.call(json, 'extensionStorage')) {
                runtime.extensionStorage = json.extensionStorage;
            }
            return targets;
        })
        .then(targets => parseGandiObject(gandiObjects, runtime, gandiAssetsPromises, extensions).then(gandi => ({targets, gandi})))
        .then(({targets, gandi}) => ({
            targets,
            extensions,
            gandi
        }));
};

/**
 * 把一个非入口舞台拆下来的变量段并进共享表：共享表没有的 id 补进去；同名同类型但 id 不同的，
 * 把本场景积木里的引用改到共享表那个 id 上——不然切过去后积木按 id 找不到变量，会自动再造一个。
 * @param {RenderedTarget} stage 该场景的舞台 target
 * @param {{variables: object, lists: object, broadcasts: object}} stripped 舞台 JSON 里拆下来的三段
 * @param {object} shared 共享的变量表（入口舞台的 variables）
 * @param {Array.<RenderedTarget>} sceneTargets 该场景的全部 target，用来改积木引用
 * @param {?Set.<string>} sceneVarIds 场景私有变量的 id（gandi.sceneVars.ids）。这些**不并进
 *     共享表**：它们只属于这一个场景，值也各是各的，并进去会被别的场景那一份顶掉。
 * @returns {?object} 这个场景自己那一份私有变量（id → Variable），一个都没有时 null
 */
const mergeStageVariablesIntoShared = function (stage, stripped, shared, sceneTargets, sceneVarIds) {
    let varRefs = null;
    const referencesTo = id => {
        if (!varRefs) varRefs = VariableUtil.getAllVarRefsForTargets(sceneTargets, true);
        return varRefs[id] || [];
    };
    // 共享表里的变量都记着入口舞台的 id；新补的也跟着记，协同和事件负载才对得上
    const existingOwner = Object.keys(shared)
        .map(id => shared[id])
        .find(v => v && v.targetId);
    const ownerId = existingOwner ? existingOwner.targetId : stage.id;
    const findByName = (name, type) => {
        for (const id in shared) {
            if (!Object.prototype.hasOwnProperty.call(shared, id)) continue;
            const v = shared[id];
            if (v && v.type === type && v.name === name) return v;
        }
        return null;
    };
    const sections = [
        ['variables', Variable.SCALAR_TYPE],
        ['lists', Variable.LIST_TYPE],
        ['broadcasts', Variable.BROADCAST_MESSAGE_TYPE]
    ];
    let own = null;
    sections.forEach(([section, type]) => {
        const entries = stripped[section] || {};
        for (const rawId in entries) {
            if (!Object.prototype.hasOwnProperty.call(entries, rawId)) continue;
            const desc = entries[rawId];
            // 积木里的引用已经被 replaceUnsafeCharsInVariableIds 换成安全 id，这里比的也得是安全 id
            const id = StringUtil.replaceUnsafeChars(rawId);
            const isBroadcast = type === Variable.BROADCAST_MESSAGE_TYPE;
            if (sceneVarIds && !isBroadcast && sceneVarIds.has(id)) {
                // 这个场景自己那一份私有变量：不并进共享表，交回给 SceneManager 装到它自己的表上
                const mine = new Variable(id, Array.isArray(desc) ? desc[0] : String(desc), type, false, ownerId);
                if (Array.isArray(desc) && desc.length > 1) mine.value = desc[1];
                if (!own) own = {};
                own[id] = mine;
                continue;
            }
            if (Object.prototype.hasOwnProperty.call(shared, id)) continue;
            let name;
            if (isBroadcast) {
                name = String(desc);
            } else {
                name = Array.isArray(desc) ? desc[0] : String(desc);
            }
            const sameName = findByName(name, type);
            if (sameName) {
                VariableUtil.updateVariableIdentifiers(referencesTo(id), sameName.id);
                continue;
            }
            // 云变量的名额按入口舞台算，这里不带云标记，只把值接上
            const variable = new Variable(id, name, type, false, ownerId);
            if (!isBroadcast && Array.isArray(desc) && desc.length > 1) {
                variable.value = desc[1];
            }
            shared[id] = variable;
        }
    });
    return own;
};

/**
 * 把一个场景的 target JSON 反序列化成休眠 target。
 *
 * 复用 parseScratchAssets / parseScratchObject / replaceUnsafeCharsInVariableIds，但不碰
 * runtime.origin、extensionStorage、monitors、gandi，也不发 LOAD_ASSETS_PROGRESS {total}——
 * 那些都是整个作品一份的，归 deserialize 管。
 *
 * 舞台的 variables/lists/broadcasts 在解析前先拆下来：所有舞台共享入口舞台那张表
 * （options.sharedStageVariables），拆下来的条目按 mergeStageVariablesIntoShared 的规则并进去，
 * 然后 stage.variables 直接指向共享表。不经 parseScratchObject 装这些变量，云变量也就不会重复计数。
 *
 * `options.sceneVarIds` 里的 id 是**这个场景自己的私有变量**，不并进共享表，原样在
 * `sceneVariables` 里返回 —— 调用方（SceneManager）会把它们装到这个场景自己的舞台表上。
 * 并进去就等于让第一个读到的场景独占它，别的场景那一份值当场丢掉。
 *
 * @param {Array.<object>} targetsJson sb3 target 对象数组；不会被改动，内部先深拷贝
 * @param {Runtime} runtime 运行时
 * @param {?JSZip} zip 资源所在的 sb3 包，纯 JSON 装载时为 null
 * @param {ImportedExtensionsInfo} extensions （入/出）扩展 id 与 URL 的累加器
 * @param {{sharedStageVariables: ?object, sceneVarIds: ?Set.<string>}} [options] 见上
 * @return {Promise.<{targets: Array.<RenderedTarget>, sceneVariables: ?object}>} 面板顺序的休眠
 *     target（已 detach），每个带数字 layerOrder（图层下标，舞台 0），由调用方消费后删除；
 *     以及这个场景自己那一份私有变量（id → Variable），没有时 null
 */
const deserializeSceneTargets = async function (targetsJson, runtime, zip, extensions, options) {
    const opts = options || {};
    const sharedStageVariables = opts.sharedStageVariables || null;
    const sceneVarIds = (opts.sceneVarIds && typeof opts.sceneVarIds.has === 'function') ? opts.sceneVarIds : null;
    let sceneVariables = null;
    const extensionsAcc = extensions || {extensionIDs: new Set(), extensionURLs: new Map()};

    // parseScratchObject 会原地改 JSON（展开压缩积木、加 targetPaneOrder），调用方的对象不能动
    const targetObjects = JSON.parse(JSON.stringify(Array.isArray(targetsJson) ? targetsJson : []))
        .filter(object => object && typeof object === 'object');
    targetObjects.forEach(stripPlaceholderCostumes);
    renameLegacyEngineIdsInTargets(targetObjects);

    const strippedStageVariables = new Map();
    if (sharedStageVariables) {
        targetObjects.forEach(object => {
            if (!object.isStage) return;
            strippedStageVariables.set(object, {
                variables: object.variables || {},
                lists: object.lists || {},
                broadcasts: object.broadcasts || {}
            });
            delete object.variables;
            delete object.lists;
            delete object.broadcasts;
        });
    }

    targetObjects.forEach((object, index) => {
        object.targetPaneOrder = index;
    });
    // 按图层顺序解析，和 deserialize 一样；没有 layerOrder 的排最后，同序保持面板顺序
    const layerKey = object => (typeof object.layerOrder === 'number' ? object.layerOrder : Infinity);
    const sortedObjects = targetObjects.slice().sort((a, b) =>
        (layerKey(a) - layerKey(b)) || (a.targetPaneOrder - b.targetPaneOrder));

    const assets = sortedObjects.map(object => parseScratchAssets(object, runtime, zip));
    // 让 storage 有机会先把资源请求发出去（与 deserialize 一致）
    await Promise.resolve();
    const parsed = await Promise.all(sortedObjects.map((object, index) =>
        parseScratchObject(object, runtime, extensionsAcc, zip, assets[index])));

    const targets = parsed
        .filter(t => t !== null)
        .map((t, i) => {
            // 图层下标：调用方据此排场景的图层顺序，然后删掉这个字段
            t.layerOrder = i;
            return t;
        })
        .sort((a, b) => a.targetPaneOrder - b.targetPaneOrder)
        .map(t => {
            delete t.targetPaneOrder;
            return t;
        });
    replaceUnsafeCharsInVariableIds(targets);

    if (sharedStageVariables) {
        const targetOfObject = new Map();
        parsed.forEach((t, i) => {
            if (t) targetOfObject.set(sortedObjects[i], t);
        });
        strippedStageVariables.forEach((stripped, object) => {
            const stage = targetOfObject.get(object);
            if (!stage) return;
            const own = mergeStageVariablesIntoShared(
                stage, stripped, sharedStageVariables, targets, sceneVarIds);
            if (own) sceneVariables = Object.assign(sceneVariables || {}, own);
            stage.variables = sharedStageVariables;
        });
    }

    // parseScratchObject 已经建了 drawable；休眠 target 不能留在舞台上
    targets.forEach(t => t.detachFromStage());
    return {targets, sceneVariables};
};

module.exports = {
    serialize: serialize,
    deserialize: deserialize,
    deserializeSceneTargets: deserializeSceneTargets,
    deserializeGandiForScene: deserializeGandiForScene,
    prepareProjectForScenes: prepareProjectForScenes,
    deserializeBlocks: deserializeBlocks,
    deserializeInputs: deserializeInputs,
    deserializeFields: deserializeFields,
    serializeBlocks: serializeBlocks,
    serializeTarget: serializeTarget,
    serializeMonitors: serializeMonitors,
    serializeOneScene: serializeOneScene,
    deserializeMonitor: deserializeMonitor,
    serializeSound: serializeSound,
    deserializeSound: deserializeSound,
    serializeComments: serializeComments,
    serializeVariables: serializeVariables,
    getExtensionIdForOpcode: getExtensionIdForOpcode,
    deserializeInputDesc: deserializeInputDesc,
    serializePrimitiveBlock: serializePrimitiveBlock,
    primitiveOpcodeInfoMap: primitiveOpcodeInfoMap,
    deserializeStandaloneBlocks: deserializeStandaloneBlocks,
    serializeStandaloneBlocks: serializeStandaloneBlocks
};
