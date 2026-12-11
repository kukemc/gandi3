const EventEmitter = require('events');

const Frames = require('./frame');
const Blocks = require('./blocks');
const Variable = require('../engine/variable');
const Comment = require('../engine/comment');
const uid = require('../util/uid');
const {Map} = require('immutable');
const log = require('../util/log');
const StringUtil = require('../util/string-util');
const VariableUtil = require('../util/variable-util');
// 顶层引入：它只依赖 cast / extension-compile / log，不会绕回这里。原来写在 duplicateVariable 里，
// 每复制一个变量就 require 一次（打包后是一次模块表查找，node 里是一次路径解析）。
const NumericVariables = require('../compiler/numeric-variables');

/**
 * @fileoverview
 * A Target is an abstract "code-running" object for the Scratch VM.
 * Examples include sprites/clones or potentially physical-world devices.
 */

/**
 * 已经为「别的场景的私有变量」警告过的 id：跨场景角色的脚本每跑一次都会查一遍，
 * 一个 id 说一次就够了。
 * @type {Set.<string>}
 */
const warnedForeignSceneVars = new Set();

class Target extends EventEmitter {

    /**
     * @param {Runtime} runtime Reference to the runtime.
     * @param {?Blocks} blocks Blocks instance for the blocks owned by this target.
     * @param {?Frames} frames Shared frames object for all clones of sprite.
     * @param {?id} id Target id.
     * @constructor
     */
    constructor (runtime, blocks, frames, id) {
        super();

        if (!blocks) {
            blocks = new Blocks(runtime);
        }

        if (!frames) {
            frames = new Frames(runtime);
        }

        /**
         * Reference to the runtime.
         * @type {Runtime}
         */
        this.runtime = runtime;
        /**
         * A unique ID for this target.
         * @type {string}
         */
        this.id = id || uid();
        /**
         * Blocks run as code for this target.
         * @type {!Blocks}
         */
        this.blocks = blocks;
        /**
         * Dictionary of variables and their values for this target.
         * Key is the variable id.
         * @type {Object.<string,*>}
         */
        this.variables = {};
        /**
         * Dictionary of comments for this target.
         * Key is the comment id.
         * @type {Object.<string,*>}
         */
        this.comments = {};
        /**
         * Per script (top block id) of this target: the thread id string and the compiled functions a
         * finished thread left for the next one (see Thread.scriptRecord). Kept here, not in a runtime-wide
         * table, and with the last one looked up remembered: starting a thread asks for it three times.
         * @type {?Map<string, {id: string, instance: ?object}>}
         */
        this._scriptRecords = null;
        this._scriptRecordsOf = null;
        /**
         * Threads started on this target since runtime.threads was last replaced (see
         * Runtime._listThread). Some may have left runtime.threads already; the list is compacted
         * when it doubles and whenever stopForTarget walks it.
         * @type {?Array<Thread>}
         */
        this._threads = null;
        this._threadsEpoch = -1;
        this._threadsCap = 8;
        this._lastRecordTop = null;
        this._lastRecord = null;
        /**
         * All frames that this target contains.
         * @type {!Frames}
         */
        this.frames = frames;
        /**
         * Dictionary of custom state for this target.
         * This can be used to store target-specific custom state for blocks which need it.
         * TODO: do we want to persist this in SB3 files?
         * @type {Object.<string,*>}
         */
        this._customState = {};

        /**
         * Currently known values for edge-activated hats.
         * Keys are block ID for the hat; values are the currently known values.
         * @type {Object.<string, *>}
         */
        this._edgeActivatedHatValues = {};

        /**
         * Maps extension ID to a JSON-serializable value.
         * @type {Object.<string, object>}
         */
        this.extensionStorage = {};
    }

    /**
     * Called when the project receives a "green flag."
     * @abstract
     */
    onGreenFlag () {}

    /**
     * Return a human-readable name for this target.
     * Target implementations should override this.
     * @abstract
     * @returns {string} Human-readable name for the target.
     */
    getName () {
        return this.id;
    }

    /**
     * Update an edge-activated hat block value.
     * @param {!string} blockId ID of hat to store value for.
     * @param {*} newValue Value to store for edge-activated hat.
     * @return {*} The old value for the edge-activated hat.
     */
    updateEdgeActivatedValue (blockId, newValue) {
        const oldValue = this._edgeActivatedHatValues[blockId];
        this._edgeActivatedHatValues[blockId] = newValue;
        return oldValue;
    }

    hasEdgeActivatedValue (blockId) {
        return Object.prototype.hasOwnProperty.call(this._edgeActivatedHatValues, blockId);
    }

    /**
     * Clear all edge-activaed hat values.
     */
    clearEdgeActivatedValues () {
        this._edgeActivatedHatValues = {};
    }

    /**
     * Look up a variable object, first by id, and then by name if the id is not found.
     * Create a new variable if both lookups fail.
     * @param {string} id Id of the variable.
     * @param {string} name Name of the variable.
     * @return {!Variable} Variable object.
     */
    lookupOrCreateVariable (id, name) {
        let variable = this.lookupVariableById(id);
        if (variable) return variable;

        variable = this.lookupVariableByNameAndType(name, Variable.SCALAR_TYPE);
        if (variable) return variable;

        // 别的场景的私有变量：在角色身上凭空建一个同 id 的本地变量会把数据静默地写到别处，
        // 还会跟着角色存盘。给一个不落地的空变量（读出来是空、写进去不保存）。
        const ghost = this.lookupForeignSceneVar(id);
        if (ghost) return ghost;

        // No variable with this name exists - create it locally.
        const newVariable = new Variable(id, name, Variable.SCALAR_TYPE, false, this.id);
        this.variables[id] = newVariable;
        if (this.runtime) this.runtime.invalidateCompiledInstances();
        return newVariable;
    }

    /**
     * 「这个 id 是场景变量，但不属于本场景」时的兜底：返回一个不落地的空变量。
     *
     * 只有**跨场景角色**踩得到 —— 普通角色只活在一个场景里，脚本也只在那个场景跑。它的脚本
     * 引用了场景 A 的私有变量、却跑在场景 B 时，读出来是空、写进去不保存，而不是在角色身上
     * 建出一个同 id 的本地变量（那会静默地把数据写到别处，还会跟着角色存盘）。
     *
     * 编译产物那条路走不到这里（jsgen 直接写 `stage.variables[id]`），靠的是舞台表里那个
     * 不可枚举的占位实例；两条路拿到的是同一个对象。
     * @param {string} id 变量 id
     * @return {?Variable} 占位实例，或 null（这个 id 不是别处的场景变量）
     */
    lookupForeignSceneVar (id) {
        const scenes = this.runtime && this.runtime.scenes;
        if (!scenes || !scenes.isForeignSceneVar || !scenes.isForeignSceneVar(id)) return null;
        const ghost = scenes.ghostSceneVar(id);
        if (!ghost) return null;
        if (!warnedForeignSceneVars.has(id)) {
            warnedForeignSceneVars.add(id);
            log.warn(`Target: 「${ghost.name}」是别的场景的私有变量，在这个场景里读出来是空`);
        }
        return ghost;
    }

    /**
     * Look up a broadcast message object with the given id and return it
     * if it exists.
     * @param {string} id Id of the variable.
     * @param {string} name Name of the variable.
     * @return {?Variable} Variable object.
     */
    lookupBroadcastMsg (id, name) {
        let broadcastMsg;
        if (id) {
            broadcastMsg = this.lookupVariableById(id);
        } else if (name) {
            broadcastMsg = this.lookupBroadcastByInputValue(name);
        } else {
            log.error('Cannot find broadcast message if neither id nor name are provided.');
        }
        if (broadcastMsg) {
            if (name && (broadcastMsg.name.toLowerCase() !== name.toLowerCase())) {
                log.error(`Found broadcast message with id: ${id}, but` +
                    `its name, ${broadcastMsg.name} did not match expected name ${name}.`);
            }
            if (broadcastMsg.type !== Variable.BROADCAST_MESSAGE_TYPE) {
                log.error(`Found variable with id: ${id}, but its type ${broadcastMsg.type}` +
                    `did not match expected type ${Variable.BROADCAST_MESSAGE_TYPE}`);
            }
            return broadcastMsg;
        }
    }

    /**
     * Look up a broadcast message with the given name and return the variable
     * if it exists. Does not create a new broadcast message variable if
     * it doesn't exist.
     * @param {string} name Name of the variable.
     * @return {?Variable} Variable object.
     */
    lookupBroadcastByInputValue (name) {
        const vars = this.variables;
        for (const propName in vars) {
            if ((vars[propName].type === Variable.BROADCAST_MESSAGE_TYPE) &&
                (vars[propName].name.toLowerCase() === name.toLowerCase())) {
                return vars[propName];
            }
        }
    }

    /**
     * Look up a variable object.
     * Search begins for local variables; then look for globals.
     * @param {string} id Id of the variable.
     * @param {string} name Name of the variable.
     * @return {!Variable} Variable object.
     */
    lookupVariableById (id) {
        // If we have a local copy, return it.
        if (Object.prototype.hasOwnProperty.call(this.variables, id)) {
            return this.variables[id];
        }
        // If the stage has a global copy, return it.
        // 舞台表里别处场景变量那一条是占位实例（读出来是空、写进去不保存），这里照常返回它 ——
        // 「这个 id 属于别的场景」于是有一个明确的结果，而不是往下掉进「凭空建一个」。
        if (this.runtime && !this.isStage) {
            // 自己场景的舞台，不是前台的：场景变量住在各自场景的舞台表里
            const stage = this.runtime.getStageForTarget(this);
            if (stage && Object.prototype.hasOwnProperty.call(stage.variables, id)) {
                return stage.variables[id];
            }
        }
    }

    /**
     * Look up a variable object by its name and variable type.
     * Search begins with local variables; then global variables if a local one
     * was not found.
     * @param {string} name Name of the variable.
     * @param {string} type Type of the variable. Defaults to Variable.SCALAR_TYPE.
     * @param {?bool} skipStage Optional flag to skip checking the stage
     * @return {?Variable} Variable object if found, or null if not.
     */
    lookupVariableByNameAndType (name, type, skipStage) {
        if (typeof name !== 'string') return;
        if (typeof type !== 'string') type = Variable.SCALAR_TYPE;
        skipStage = skipStage || false;

        for (const varId in this.variables) {
            const currVar = this.variables[varId];
            if (currVar.name === name && currVar.type === type) {
                return currVar;
            }
        }

        if (!skipStage && this.runtime && !this.isStage) {
            const stage = this.runtime.getStageForTarget(this);
            if (stage) {
                for (const varId in stage.variables) {
                    const currVar = stage.variables[varId];
                    if (currVar.name === name && currVar.type === type) {
                        return currVar;
                    }
                }
            }
        }

        return null;
    }

    /**
     * Look up if a variable is being used based on its name and type.
     * @param {string} name Name of the variable.
     * @param {string} type Type of the variable. Defaults to Variable.SCALAR_TYPE.
     * @return {?bool} True if found, or false if not.
     */
    findVariableUsage (name, type) {
        if (typeof name !== 'string') return;
        if (typeof type !== 'string') type = Variable.SCALAR_TYPE;

        const fieldKey = type ? 'LIST' : 'VARIABLE';
        for (const blockId in this.blocks._blocks) {
            const block = this.blocks._blocks[blockId];
            if (block.fields[fieldKey] && block.opcode.startsWith('data_') && block.fields[fieldKey].value === name) {
                return true;
            }
        }

        return false;
    }

    /**
    * Look up a list object for this target, and create it if one doesn't exist.
    * Search begins for local lists; then look for globals.
    * @param {!string} id Id of the list.
    * @param {!string} name Name of the list.
    * @return {!Varible} Variable object representing the found/created list.
     */
    lookupOrCreateList (id, name) {
        let list = this.lookupVariableById(id);
        if (list) return list;

        list = this.lookupVariableByNameAndType(name, Variable.LIST_TYPE);
        if (list) return list;

        // 别的场景的私有列表：同 lookupOrCreateVariable，给一个不落地的空列表
        const ghost = this.lookupForeignSceneVar(id);
        if (ghost) return ghost;

        // No variable with this name exists - create it locally.
        const newList = new Variable(id, name, Variable.LIST_TYPE, false, this.id);
        this.variables[id] = newList;
        return newList;
    }

    /**
     * Creates a variable with the given id and name and adds it to the
     * dictionary of variables.
     * @param {string} id Id of variable
     * @param {string} name Name of variable.
     * @param {string} type Type of variable, '', 'broadcast_msg', or 'list'
     * @param {boolean} isCloud Whether the variable to create has the isCloud flag set.
     * @param {boolean} isRemoteOperation - Set to true if this is a remote operation
     * Additional checks are made that the variable can be created as a cloud variable.
     */
    createVariable (id, name, type, isCloud, isRemoteOperation) {
        // 占位实例只是「别的场景有这个 id」的记号，不算这张表已经有这个变量了
        if (Variable.isSceneGhost(this.variables[id])) delete this.variables[id];
        if (!Object.prototype.hasOwnProperty.call(this.variables, id)) {
            const newVariable = new Variable(id, name, type, false, this.id);
            if (isCloud && this.isStage && this.runtime.canAddCloudVariable()) {
                newVariable.isCloud = true;
                this.runtime.addCloudVariable();
                this.runtime.ioDevices.cloud.requestCreateVariable(newVariable);
            }
            this.variables[id] = newVariable;
            this.runtime.invalidateCompiledInstances();
            if (!isRemoteOperation) {
                this.runtime.emitTargetVariablesChanged(this.originalTargetId,
                    [id, type, 'add', {name, value: newVariable.value, isCloud: newVariable.isCloud}]
                );
            }
        }
    }

    /**
     * Creates a comment with the given properties.
     * @param {string} id Id of the comment.
     * @param {string} blockId Optional id of the block the comment is attached
     * to if it is a block comment.
     * @param {string} text The text the comment contains.
     * @param {number} x The x coordinate of the comment on the workspace.
     * @param {number} y The y coordinate of the comment on the workspace.
     * @param {number} width The width of the comment when it is full size
     * @param {number} height The height of the comment when it is full size
     * @param {boolean} minimized Whether the comment is minimized.
     * @param {boolean} isRemoteOperation - set to true if this is a remote operation
     */
    createComment (id, blockId, text, x, y, width, height, minimized, isRemoteOperation) {
        if (!Object.prototype.hasOwnProperty.call(this.comments, id)) {
            const newComment = new Comment(id, text, x, y,
                width, height, minimized);
            if (blockId) {
                newComment.blockId = blockId;
                const blockWithComment = this.blocks.getBlock(blockId);
                if (blockWithComment) {
                    blockWithComment.comment = id;
                } else {
                    log.warn(`Could not find block with id ${blockId
                    } associated with commentId: ${id}`);
                }
            }
            this.comments[id] = newComment;

            if (!isRemoteOperation) {
                this.runtime.emitTargetCommentsChanged(this.originalTargetId, ['add', id, newComment]);
            }
        }
    }

    /**
     * Creates a frame with the given properties.
     * @param {string} id Id of the frame.
     * @param {string} title The text the frame contains.
     * @param {number} x The x coordinate of the frame on the workspace.
     * @param {number} y The y coordinate of the frame on the workspace.
     * @param {number} width The width of the frame when it is full size
     * @param {number} height The height of the frame when it is full size
     */
    createFrame (frame) {
        return this.frames.createFrame(frame);
    }

    /**
     * Removes the frame with the given id from the dictionary of frames.
     * @param {string} id Id of frame to delete.
     */
    deleteFrame (id) {
        this.frames.deleteFrame(id);
    }

    /**
     * Renames the variable with the given id to newName.
     * @param {string} id Id of variable to rename.
     * @param {string} newName New name for the variable.
     */
    renameVariable (id, newName) {
        if (Object.prototype.hasOwnProperty.call(this.variables, id)) {
            const variable = this.variables[id];
            if (variable.id === id) {
                const oldName = variable.name;
                variable.name = newName;
                // 广播的 value 就是它的名字：存盘写的是 value（sb3 serializeVariables），
                // 只改 name 的话重开作品消息名退回旧名，而积木字段里已经是新名字，接收帽子全部失灵（#579）
                if (variable.type === Variable.BROADCAST_MESSAGE_TYPE) {
                    variable.value = newName;
                }

                if (this.runtime) {
                    // 「x 的变量」按名字找的，编译产物里查到的那个变量可能不再是它
                    this.runtime.invalidateCompiledInstances();
                    if (variable.isCloud && this.isStage) {
                        this.runtime.ioDevices.cloud.requestRenameVariable(oldName, newName);
                    }

                    if (variable.type === Variable.SCALAR_TYPE) {
                        // sensing__of may be referencing to this variable.
                        // Change the reference.
                        let blockUpdated = false;
                        // sensing_of 按名字引用，休眠场景的积木也得跟着改
                        const scenes = this.runtime.scenes;
                        const allTargets = scenes ? scenes.allOriginalTargets() : this.runtime.targets;
                        const objectName = this.isStage ? '_stage_' : this.getName();
                        allTargets.forEach(t => {
                            blockUpdated = t.blocks.updateSensingOfReference(
                                oldName,
                                newName,
                                objectName
                            ) || blockUpdated;
                        });
                        /*
                         * 卸载的场景连 target 都没有了，上面那一圈扫不到它，只能去改快照 JSON。
                         * 漏掉的话卸载 → 改名 → 重载回来，那些 sensing_of 就指着一个不存在的名字。
                         * 改的不是工作区里的积木，所以不参与 blockUpdated（不必刷新工作区）。
                         */
                        if (scenes && scenes.renameSensingOfInUnloaded) {
                            scenes.renameSensingOfInUnloaded(oldName, newName, objectName);
                        }
                        // Request workspace change only if sensing_of blocks were actually updated.
                        if (blockUpdated) this.runtime.requestBlocksUpdate();
                    }

                    const blocks = this.runtime.monitorBlocks;
                    blocks.changeBlock({
                        id: id,
                        element: 'field',
                        name: variable.type === Variable.LIST_TYPE ? 'LIST' : 'VARIABLE',
                        value: id
                    }, this.runtime);
                    const monitorBlock = blocks.getBlock(variable.id);
                    if (monitorBlock) {
                        this.runtime.requestUpdateMonitor(Map({
                            id: id,
                            params: blocks._getBlockParams(monitorBlock)
                        }));
                    }
                }

            }
        }
    }

    /**
     * 舞台上的全局变量现在能不能删：还有别处的积木在用它就不能。
     *
     * 积木栏要在动手之前问这个 —— Blockly 删变量会先把**当前角色**里用到它的积木删光，
     * 等 VM 说「不行」时那些积木已经没了，变量却还在。
     * @param {string} id 变量 id
     * @param {?string} exceptTargetId 不算在内的角色：积木栏删变量时先清掉当前角色自己的
     *     积木，所以问的时候它那份不算
     * @return {?{sprites: string[], unloadedScene: boolean}} 能删时是 null；
     *     sprites 是还在用它的其他角色名，unloadedScene 是卸载中的场景在用它
     */
    globalVariableBlockers (id, exceptTargetId) {
        const variable = this.variables[id];
        if (!this.isStage || !variable) return null;
        const scenes = this.runtime.scenes;
        // 卸载过的场景的积木扫不到（target 已经释放了），只能查卸载那一刻算好的影子索引。
        const unloadedScene = Boolean(scenes && scenes.isVariableUsedByUnloaded &&
            scenes.isVariableUsedByUnloaded(id));
        // 全局变量跨场景共享，别的场景的积木还在用也不能删
        const allTargets = scenes ?
            scenes.allOriginalTargets() :
            this.runtime.targets.filter(t => t.isOriginal);
        const sprites = [];
        for (const target of allTargets) {
            if (target !== this && target.id !== exceptTargetId &&
                target.findVariableUsage(variable.name, variable.type)) {
                sprites.push(target.getName());
            }
        }
        if (!unloadedScene && sprites.length === 0) return null;
        return {sprites, unloadedScene};
    }

    /**
     * Removes the variable with the given id from the dictionary of variables.
     * @param {string} id Id of variable to delete.
     * @param {boolean} isRemoteOperation - set to true if this is a remote operation
     */
    deleteVariable (id, isRemoteOperation) {
        if (Object.prototype.hasOwnProperty.call(this.variables, id)) {
            // Get info about the variable before deleting it
            const deletedVariableName = this.variables[id].name;
            const deletedVariableType = this.variables[id].type;
            const deletedVariableWasCloud = this.variables[id].isCloud;

            if (this.isStage) {
                const blockers = this.globalVariableBlockers(id);
                if (blockers) {
                    /*
                     * 拒绝删除时不再 alert：原来的文案 id 没有任何地方定义，弹出来是「undefined」，
                     * 而且同一次删除会被两个监听各调一遍，弹两个。交给编辑器用自己的对话框说；
                     * 没人接才退回浏览器的 alert。
                     */
                    if (!isRemoteOperation) {
                        const info = {id, name: deletedVariableName, type: deletedVariableType, ...blockers};
                        if (this.runtime && this.runtime.listenerCount('GLOBAL_VARIABLE_DELETE_BLOCKED') > 0) {
                            this.runtime.emit('GLOBAL_VARIABLE_DELETE_BLOCKED', info);
                        } else {
                            // eslint-disable-next-line no-alert
                            alert(`Can't delete "${deletedVariableName}": other sprites or scenes still use it.`);
                        }
                    }
                    return;
                }
            }
            delete this.variables[id];
            if (this.runtime) this.runtime.invalidateCompiledInstances();
            if (!isRemoteOperation) {
                this.runtime.emitTargetVariablesChanged(this.originalTargetId,
                    [id, deletedVariableType, 'delete', {name: deletedVariableName}]
                );
            }
            if (this.runtime) {
                if (deletedVariableWasCloud && this.isStage) {
                    this.runtime.ioDevices.cloud.requestDeleteVariable(deletedVariableName);
                    this.runtime.removeCloudVariable();
                }
                this.runtime.monitorBlocks.deleteBlock(id);
                this.runtime.requestRemoveMonitor(id, isRemoteOperation);
            }
        }
    }

    /**
     * Remove this target's monitors from the runtime state and remove the
     * target-specific monitored blocks (e.g. local variables, global variables for the stage, x-position).
     * NOTE: This does not delete any of the stage monitors like backdrop name.
     */
    deleteMonitors () {
        this.runtime.requestRemoveMonitorByTargetId(this.id);
        let targetSpecificMonitorBlockIds;
        if (this.isStage) {
            // This only deletes global variables and not other stage monitors like backdrop number.
            targetSpecificMonitorBlockIds = Object.keys(this.variables);
        } else {
            targetSpecificMonitorBlockIds = Object.keys(this.runtime.monitorBlocks._blocks)
                .filter(key => this.runtime.monitorBlocks._blocks[key].targetId === this.id);
        }
        for (const blockId of targetSpecificMonitorBlockIds) {
            this.runtime.monitorBlocks.deleteBlock(blockId);
        }
    }

    /**
     * Create a clone of the variable with the given id from the dictionary of
     * this target's variables.
     * @param {string} id Id of variable to duplicate.
     * @param {boolean=} optKeepOriginalId Optional flag to keep the original variable ID
     * @param {!object} targetId ID of the target which owns the variable.
     * for the duplicate variable. This is necessary when cloning a sprite, for example.
     * @return {?Variable} The duplicated variable, or null if
     * the original variable was not found.
     */
    duplicateVariable (id, optKeepOriginalId, targetId) {
        if (Object.prototype.hasOwnProperty.call(this.variables, id)) {
            const originalVariable = this.variables[id];
            // 克隆体（保留 id）的槽模式变量一步造好，不经过「数据属性改取值器」，见 numeric-variables 的 cloneSlotted
            if (optKeepOriginalId && originalVariable._slot && originalVariable.type === Variable.SCALAR_TYPE) {
                const slotted = NumericVariables.cloneSlotted(originalVariable, targetId, this.runtime);
                if (slotted !== null) return slotted;
            }
            const newVariable = new Variable(
                optKeepOriginalId ? id : null, // conditionally keep original id or generate a new one
                originalVariable.name,
                originalVariable.type,
                originalVariable.isCloud,
                targetId
            );
            if (newVariable.type === Variable.LIST_TYPE) {
                newVariable.value = originalVariable.value.slice(0);
            } else {
                newVariable.value = originalVariable.value;
                // Clones share compiled scripts with their original, so a variable the compiler keeps
                // in an unboxed slot must be in slot mode on the clone as well.
                if (originalVariable._slot) {
                    NumericVariables.promote(newVariable, this.runtime);
                }
            }
            return newVariable;
        }
        return null;
    }

    /**
     * Duplicate the dictionary of this target's variables as part of duplicating.
     * this target or making a clone.
     * @param {!object} targetId ID of the target which owns this variables.
     * @param {object=} optBlocks Optional block container for the target being duplicated.
     * If provided, new variables will be generated with new UIDs and any variable references
     * in this blocks container will be updated to refer to the corresponding new IDs.
     * @return {object} The duplicated dictionary of variables
     */
    duplicateVariables (targetId, optBlocks) {
        if (!optBlocks) {
            // 建克隆体走这里（保留 id）：每个克隆体一次，原来的 reduce + 闭包 + 每个 id 一次 hasOwnProperty
            // 在十来个变量的角色上占建克隆体的一成。结果逐项相同：同样的键序（Object.keys）、同样的对象。
            const variables = this.variables;
            const ids = Object.keys(variables);
            const copy = {};
            for (let i = 0; i < ids.length; i++) {
                const newVariable = this.duplicateVariable(ids[i], true, targetId);
                copy[newVariable.id] = newVariable;
            }
            return copy;
        }
        let allVarRefs;
        if (optBlocks) {
            allVarRefs = optBlocks.getAllVariableAndListReferences();
        }
        return Object.keys(this.variables).reduce((accum, varId) => {
            const newVariable = this.duplicateVariable(varId, !optBlocks, targetId);
            accum[newVariable.id] = newVariable;
            if (optBlocks && allVarRefs) {
                const currVarRefs = allVarRefs[varId];
                if (currVarRefs) {
                    this.mergeVariables(varId, newVariable.id, currVarRefs);
                }
            }
            return accum;
        }, {});
    }

    /**
     * Post/edit sprite info.
     * @param {object} data An object with sprite info data to set.
     * @abstract
     */
    postSpriteInfo () {}

    /**
     * Retrieve custom state associated with this target and the provided state ID.
     * @param {string} stateId - specify which piece of state to retrieve.
     * @returns {*} the associated state, if any was found.
     */
    getCustomState (stateId) {
        return this._customState[stateId];
    }

    /**
     * Store custom state associated with this target and the provided state ID.
     * @param {string} stateId - specify which piece of state to store on this target.
     * @param {*} newValue - the state value to store.
     */
    setCustomState (stateId, newValue) {
        this._customState[stateId] = newValue;
    }

    /**
     * Call to destroy a target.
     * @abstract
     */
    dispose () {
        this._customState = {};

        if (this.runtime) {
            this.runtime.removeExecutable(this);
        }
    }

    // Variable Conflict Resolution Helpers

    /**
     * Get the names of all the variables of the given type that are in scope for this target.
     * For targets that are not the stage, this includes any target-specific
     * variables as well as any stage variables unless the skipStage flag is true.
     * For the stage, this is all stage variables.
     * @param {string} type The variable type to search for; defaults to Variable.SCALAR_TYPE
     * @param {?bool} skipStage Optional flag to skip the stage.
     * @return {Array<string>} A list of variable names
     */
    getAllVariableNamesInScopeByType (type, skipStage) {
        if (typeof type !== 'string') type = Variable.SCALAR_TYPE;
        skipStage = skipStage || false;
        const targetVariables = Object.values(this.variables)
            .filter(v => v.type === type)
            .map(variable => variable.name);
        if (skipStage || this.isStage || !this.runtime) {
            return targetVariables;
        }
        const stage = this.runtime.getStageForTarget(this);
        const stageVariables = stage.getAllVariableNamesInScopeByType(type);
        return targetVariables.concat(stageVariables);
    }

    /**
     * Merge variable references with another variable.
     * @param {string} idToBeMerged ID of the variable whose references need to be updated
     * @param {string} idToMergeWith ID of the variable that the old references should be replaced with
     * @param {?Array<Object>} optReferencesToUpdate Optional context of the change.
     * Defaults to all the blocks in this target.
     * @param {?string} optNewName New variable name to merge with. The old
     * variable name in the references being updated should be replaced with this new name.
     * If this parameter is not provided or is '', no name change occurs.
     */
    mergeVariables (idToBeMerged, idToMergeWith, optReferencesToUpdate, optNewName) {
        const referencesToChange = optReferencesToUpdate ||
            // TODO should there be a separate helper function that traverses the blocks
            // for all references for a given ID instead of doing the below..?
            this.blocks.getAllVariableAndListReferences()[idToBeMerged];

        VariableUtil.updateVariableIdentifiers(referencesToChange, idToMergeWith, optNewName);
    }

    /**
     * Share a local variable (and given references for that variable) to the stage.
     * @param {string} varId The ID of the variable to share.
     * @param {Array<object>} varRefs The list of variable references being shared,
     * that reference the given variable ID. The names and IDs of these variable
     * references will be updated to refer to the new (or pre-existing) global variable.
     */
    shareLocalVariableToStage (varId, varRefs) {
        if (!this.runtime) return;
        const variable = this.variables[varId];
        if (!variable) {
            log.warn(`Cannot share a local variable to the stage if it's not local.`);
            return;
        }
        const stage = this.runtime.getStageForTarget(this);
        // If a local var is being shared with the stage,
        // sharing will make the variable global, resulting in a conflict
        // with the existing local variable. Preemptively Resolve this conflict
        // by renaming the new global variable.

        // First check if we've already done the local to global transition for this
        // variable. If we have, merge it with the global variable we've already created.
        const varIdForStage = `StageVarFromLocal_${varId}`;
        let stageVar = stage.lookupVariableById(varIdForStage);
        // If a global var doesn't already exist, create a new one with a fresh name.
        // Use the ID we created above so that we can lookup this new variable in the
        // future if we decide to share this same variable again.
        if (!stageVar) {
            const varName = variable.name;
            const varType = variable.type;

            const newStageName = `Stage: ${varName}`;
            stageVar = this.runtime.createNewGlobalVariable(newStageName, varIdForStage, varType);
        }
        // Update all variable references to use the new name and ID
        this.mergeVariables(varId, stageVar.id, varRefs, stageVar.name);
    }

    /**
     * Share a local variable with a sprite, merging with one of the same name and
     * type if it already exists on the sprite, or create a new one.
     * @param {string} varId Id of the variable to share
     * @param {Target} sprite The sprite to share the variable with
     * @param {Array<object>} varRefs A list of all the variable references currently being shared.
     */
    shareLocalVariableToSprite (varId, sprite, varRefs) {
        if (!this.runtime) return;
        if (this.isStage) return;
        const variable = this.variables[varId];
        if (!variable) {
            log.warn(`Tried to call 'shareLocalVariableToSprite' with a non-local variable.`);
            return;
        }
        const varName = variable.name;
        const varType = variable.type;
        // Check if the receiving sprite already has a variable of the same name and type
        // and use the existing variable, otherwise create a new one.
        const existingLocalVar = sprite.lookupVariableByNameAndType(varName, varType);
        let newVarId;
        if (existingLocalVar) {
            newVarId = existingLocalVar.id;
        } else {
            const newVar = new Variable(null, varName, varType, false, sprite.id);
            newVarId = newVar.id;
            sprite.variables[newVarId] = newVar;
            this.runtime.emitTargetVariablesChanged(sprite.originalTargetId,
                [newVarId, varType, 'add', {name: newVar.name, value: newVar.value, isCloud: newVar.isCloud}]
            );
        }

        // Merge with the local variable on the new sprite.
        this.mergeVariables(varId, newVarId, varRefs);
    }

    /**
     * Given a list of variable referencing fields, shares those variables with
     * the target with the provided id, resolving any variable conflicts that arise
     * using the following rules:
     *
     * If this target is the stage, exit. There are no conflicts that arise
     * from sharing variables from the stage to another sprite. The variables
     * already exist globally, so no further action is needed.
     *
     * If a variable being referenced is a global variable, do nothing. The
     * global variable already exists so no further action is needed.
     *
     * If a variable being referenced is local, and
     * 1) The receiving target is a sprite:
     * create a new local variable or merge with an existing local variable
     * of the same name and type. Update all the referencing fields
     * for the original variable to reference the new variable.
     * 2) The receiving target is the stage:
     * Create a new global variable with a fresh name and update all the referencing
     * fields to reference the new variable.
     *
     * @param {Array<object>} blocks The blocks containing
     * potential conflicting references to variables.
     * @param {Target} receivingTarget The target receiving the variables
     */
    resolveVariableSharingConflictsWithTarget (blocks, receivingTarget) {
        if (this.isStage) return;

        // Get all the variable references in the given list of blocks
        const allVarListRefs = this.blocks.getAllVariableAndListReferences(blocks);

        // For all the variables being referenced, check for which ones are local
        // to this target, and resolve conflicts based on whether the receiving target
        // is a sprite (with a conflicting local variable) or whether it is
        // the stage (which cannot have local variables)
        for (const varId in allVarListRefs) {
            const currVar = this.variables[varId];
            if (!currVar) continue; // The current variable is global, there shouldn't be any conflicts here, skip it.

            // Get the list of references for the current variable id
            const currVarListRefs = allVarListRefs[varId];

            if (receivingTarget.isStage) {
                this.shareLocalVariableToStage(varId, currVarListRefs);
            } else {
                this.shareLocalVariableToSprite(varId, receivingTarget, currVarListRefs);
            }
        }
    }

    resolveVariableSharingConflicts (blocks) {
        // Get all the variable references in the given list of blocks
        const allVarList = this.blocks.getAllVariableAndListWithBlocks(blocks, true);

        for (let index = 0; index < allVarList.length; index++) {
            const [varName, varType, varOrListField] = allVarList[index];
            const maybeOldVarOrList = {current: null, stage: null, other: null};
            const targets = this.runtime.targets.filter(i => i.isOriginal);

            targets.forEach(target => {
                const varOrList = target.lookupVariableByNameAndType(varName, varType, true);
                if (varOrList) {
                    if (target.id === this.id) {
                        maybeOldVarOrList.current = varOrList;
                    } else if (target.isStage) {
                        maybeOldVarOrList.stage = varOrList;
                    } else {
                        maybeOldVarOrList.other = varOrList;
                    }
                }
            });

            /**
             * If there are variables or lists with the same name in both the global and current target,
             * ensure that they are consistent.
             * if it exists in other targets, create it as a private one.
             * if it doesn't exist in any target, create it as a global variable.
             */
            if (maybeOldVarOrList.stage || maybeOldVarOrList.current) {
                const varOrList = maybeOldVarOrList.stage || maybeOldVarOrList.current;
                if (varOrList.id !== varOrListField.id) {
                    varOrListField.id = varOrList.id;
                }
            } else if (maybeOldVarOrList.other) {
                this.createVariable(varOrListField.id, varName, varType);
            } else {
                const isCloud = varName.startsWith('☁ ');
                const stage = this.runtime.getStageForTarget(this);
                const idBroadcast = varType === Variable.BROADCAST_MESSAGE_TYPE;
                stage.createVariable(varOrListField.id, varName, varType, !idBroadcast && isCloud);
            }
        }
    }
    /**
     * Fixes up variable references in this target avoiding conflicts with
     * pre-existing variables in the same scope.
     * This is used when uploading this target as a new sprite into an existing
     * project, where the new sprite may contain references
     * to variable names that already exist as global variables in the project
     * (and thus are in scope for variable references in the given sprite).
     *
     * If this target has a block that references an existing global variable and that
     * variable *does not* exist in this target (e.g. it was a global variable in the
     * project the sprite was originally exported from), merge the variables. This entails
     * fixing the variable references in this sprite to reference the id of the pre-existing global variable.
     *
     * If this target has a block that references an existing global variable and that
     * variable does exist in the target itself (e.g. it's a local variable in the sprite being uploaded),
     * then the local variable is renamed to distinguish itself from the pre-existing variable.
     * All blocks that reference the local variable will be updated to use the new name.
     */
    // TODO (#1360) This function is too long, add some helpers for the different chunks and cases...
    fixUpVariableReferences () {
        if (!this.runtime) return; // There's no runtime context to conflict with
        if (this.isStage) return; // Stage can't have variable conflicts with itself (and also can't be uploaded)
        const stage = this.runtime.getStageForTarget(this);
        if (!stage || !stage.variables) return;

        const renameConflictingLocalVar = (id, name, type) => {
            const conflict = stage.lookupVariableByNameAndType(name, type);
            if (conflict) {
                const newName = StringUtil.unusedName(
                    `${this.getName()}: ${name}`,
                    this.getAllVariableNamesInScopeByType(type));
                this.renameVariable(id, newName);
                return newName;
            }
            return null;
        };

        const allReferences = this.blocks.getAllVariableAndListReferences(null, true);
        const unreferencedLocalVarIds = [];
        if (Object.keys(this.variables).length > 0) {
            for (const localVarId in this.variables) {
                if (!Object.prototype.hasOwnProperty.call(this.variables, localVarId)) continue;
                if (!allReferences[localVarId]) unreferencedLocalVarIds.push(localVarId);
            }
        }
        const conflictIdsToReplace = Object.create(null);
        const conflictNamesToReplace = Object.create(null);

        // Cache the list of all variable names by type so that we don't need to
        // re-calculate this in every iteration of the following loop.
        const varNamesByType = {};
        const allVarNames = type => {
            const namesOfType = varNamesByType[type];
            if (namesOfType) return namesOfType;
            varNamesByType[type] = this.runtime.getAllVarNamesOfType(type);
            return varNamesByType[type];
        };

        for (const varId in allReferences) {
            // We don't care about which var ref we get, they should all have the same var info
            const varRef = allReferences[varId][0];
            const varName = varRef.referencingField.value;
            const varType = varRef.type;
            if (this.lookupVariableById(varId)) {
                // Found a variable with the id in either the target or the stage,
                // figure out which one.
                if (Object.prototype.hasOwnProperty.call(this.variables, varId)) {
                    // If the target has the variable, then check whether the stage
                    // has one with the same name and type. If it does, then rename
                    // this target specific variable so that there is a distinction.
                    const newVarName = renameConflictingLocalVar(varId, varName, varType);

                    if (newVarName) {
                        // We are not calling this.blocks.updateBlocksAfterVarRename
                        // here because it will search through all the blocks. We already
                        // have access to all the references for this var id.
                        allReferences[varId].map(ref => {
                            ref.referencingField.value = newVarName;
                            return ref;
                        });
                    }
                }
            } else {
                // We didn't find the referenced variable id anywhere,
                // Treat it as a reference to a global variable (from the original
                // project this sprite was exported from).
                // Check for whether a global variable of the same name and type exists,
                // and if so, track it to merge with the existing global in a second pass of the blocks.
                const existingVar = stage.lookupVariableByNameAndType(varName, varType);
                if (existingVar) {
                    if (!conflictIdsToReplace[varId]) {
                        conflictIdsToReplace[varId] = existingVar.id;
                    }
                } else {
                    // A global variable with the same name did not already exist,
                    // create a new one such that it does not conflict with any
                    // names of local variables of the same type.
                    const allNames = allVarNames(varType);
                    const freshName = StringUtil.unusedName(varName, allNames);
                    stage.createVariable(varId, freshName, varType);
                    if (!conflictNamesToReplace[varId]) {
                        conflictNamesToReplace[varId] = freshName;
                    }
                }
            }
        }
        // Rename any local variables that were missed above because they aren't
        // referenced by any blocks
        for (const id in unreferencedLocalVarIds) {
            const varId = unreferencedLocalVarIds[id];
            const name = this.variables[varId].name;
            const type = this.variables[varId].type;
            renameConflictingLocalVar(varId, name, type);
        }
        // Handle global var conflicts with existing global vars (e.g. a sprite is uploaded, and has
        // blocks referencing some variable that the sprite does not own, and this
        // variable conflicts with a global var)
        // In this case, we want to merge the new variable referenes with the
        // existing global variable
        for (const conflictId in conflictIdsToReplace) {
            const existingId = conflictIdsToReplace[conflictId];
            const referencesToUpdate = allReferences[conflictId];
            this.mergeVariables(conflictId, existingId, referencesToUpdate);
        }

        // Handle global var conflicts existing local vars (e.g a sprite is uploaded,
        // and has blocks referencing some variable that the sprite does not own, and this
        // variable conflcits with another sprite's local var).
        // In this case, we want to go through the variable references and update
        // the name of the variable in that reference.
        for (const conflictId in conflictNamesToReplace) {
            const newName = conflictNamesToReplace[conflictId];
            const referencesToUpdate = allReferences[conflictId];
            referencesToUpdate.map(ref => {
                ref.referencingField.value = newName;
                return ref;
            });
        }
    }

    // compatible with extensions
    emitFast (...args) {
        this.emit(args);
    }

}

module.exports = Target;
