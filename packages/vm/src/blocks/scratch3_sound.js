const MathUtil = require('../util/math-util');
const Cast = require('../util/cast');
const getMonitorIdForBlockWithArgs = require('../util/get-monitor-id');
const Clone = require('../util/clone');
const SoundTransport = require('../util/sound-transport');
const {resolveAlias, findIndexByPath} = require('../util/folder-tree');

/** 声音下拉里「所有声音」的值。 */
const ALL_SOUNDS = '_all_';

/**
 * Occluded boolean value to make its use more understandable.
 * @const {boolean}
 */
const STORE_WAITING = true;

class Scratch3SoundBlocks {
    constructor (runtime) {
        /**
         * The runtime instantiating this block package.
         * @type {Runtime}
         */
        this.runtime = runtime;

        this.waitingSounds = {};

        /**
         * 被摘出来自己播完的声音，按角色分组。
         *
         * 一个声音在整个作品里只有一个播放器（scratch-audio 的 SoundBank 按 soundId 存），
         * 所以原版里同一个声音换个角色播就会把前一个掐掉 —— 五十颗子弹同时开枪只听得见
         * 一声。这里在换角色播之前把正在响的那一份摘下来（SoundPlayer.take），让它自己播完。
         * @type {Map<RenderedTarget, Set<SoundPlayer>>}
         */
        this._detachedPlayers = new Map();

        // Clear sound effects on green flag and stop button events.
        this.stopAllSounds = this.stopAllSounds.bind(this);
        this._stopWaitingSoundsForTarget = this._stopWaitingSoundsForTarget.bind(this);
        this._clearEffectsForAllTargets = this._clearEffectsForAllTargets.bind(this);
        if (this.runtime) {
            this.runtime.on('PROJECT_STOP_ALL', this.stopAllSounds);
            this.runtime.on('PROJECT_STOP_ALL', this._clearEffectsForAllTargets);
            this.runtime.on('STOP_FOR_TARGET', this._stopWaitingSoundsForTarget);
            this.runtime.on('PROJECT_START', this._clearEffectsForAllTargets);
        }

        this._onTargetCreated = this._onTargetCreated.bind(this);
        if (this.runtime) {
            runtime.on('targetWasCreated', this._onTargetCreated);
        }

        /**
         * 按标签设的音量（反馈 #602），键是小写的标签名，值 0–100；没设过的标签是 100，不存。
         *
         * 这是运行时状态，不进作品：点绿旗、换作品时清空（和音效一样）。标签本身记在声音上
         * （`sound.tags`），跟着作品保存。
         * @type {Map<string, number>}
         */
        this._tagVolumes = new Map();
        this._resetTagVolumes = this._resetTagVolumes.bind(this);
        if (this.runtime) {
            this.runtime.on('PROJECT_START', this._resetTagVolumes);
            this.runtime.on('RUNTIME_DISPOSED', this._resetTagVolumes);
        }
    }

    /**
     * The key to load & store a target's sound-related state.
     * @type {string}
     */
    static get STATE_KEY () {
        return 'Scratch.sound';
    }

    /**
     * The default sound-related state, to be used when a target has no existing sound state.
     * @type {SoundState}
     */
    static get DEFAULT_SOUND_STATE () {
        return {
            effects: {
                pitch: 0,
                pan: 0
            }
        };
    }

    /**
     * The minimum and maximum MIDI note numbers, for clamping the input to play note.
     * @type {{min: number, max: number}}
     */
    static get MIDI_NOTE_RANGE () {
        return {min: 36, max: 96}; // C2 to C7
    }

    /**
     * The minimum and maximum beat values, for clamping the duration of play note, play drum and rest.
     * 100 beats at the default tempo of 60bpm is 100 seconds.
     * @type {{min: number, max: number}}
     */
    static get BEAT_RANGE () {
        return {min: 0, max: 100};
    }

    /** The minimum and maximum tempo values, in bpm.
     * @type {{min: number, max: number}}
     */
    static get TEMPO_RANGE () {
        return {min: 20, max: 500};
    }

    /** The minimum and maximum values for each sound effect.
     * @type {{effect:{min: number, max: number}}}
     */
    /**
     * 最多同时有多少个「摘出来自己播完」的声部。到顶之后先停最早的那个。
     * @type {number}
     */
    static get MAX_DETACHED_PLAYERS () {
        return 64;
    }

    static get EFFECT_RANGE () {
        return {
            pitch: {min: -360, max: 360}, // -3 to 3 octaves
            pan: {min: -100, max: 100} // 100% left to 100% right
        };
    }

    /** The minimum and maximum values for sound effects when miscellaneous limits are removed. */
    static get LARGER_EFFECT_RANGE () {
        return {
            // scratch-audio throws if pitch is too big because some math results in Infinity
            pitch: {min: -1000, max: 1000},

            // No reason for these to go beyond 100
            pan: {min: -100, max: 100}
        };
    }

    /**
     * @param {Target} target - collect sound state for this target.
     * @returns {SoundState} the mutable sound state associated with that target. This will be created if necessary.
     * @private
     */
    _getSoundState (target) {
        let soundState = target.getCustomState(Scratch3SoundBlocks.STATE_KEY);
        if (!soundState) {
            soundState = Clone.simple(Scratch3SoundBlocks.DEFAULT_SOUND_STATE);
            target.setCustomState(Scratch3SoundBlocks.STATE_KEY, soundState);
            target.soundEffects = soundState.effects;
        }
        return soundState;
    }

    /**
     * When a Target is cloned, clone the sound state.
     * @param {Target} newTarget - the newly created target.
     * @param {Target} [sourceTarget] - the target used as a source for the new clone, if any.
     * @listens Runtime#event:targetWasCreated
     * @private
     */
    _onTargetCreated (newTarget, sourceTarget) {
        if (sourceTarget) {
            const soundState = sourceTarget.getCustomState(Scratch3SoundBlocks.STATE_KEY);
            if (soundState && newTarget) {
                newTarget.setCustomState(Scratch3SoundBlocks.STATE_KEY, Clone.simple(soundState));
                this._syncEffectsForTarget(newTarget);
            }
        }
    }

    /**
     * Retrieve the block primitives implemented by this package.
     * @return {object.<string, Function>} Mapping of opcode to Function.
     */
    getPrimitives () {
        return {
            sound_play: this.playSound,
            sound_playuntildone: this.playSoundAndWait,
            sound_stopallsounds: this.stopAllSounds,
            sound_seteffectto: this.setEffect,
            sound_changeeffectby: this.changeEffect,
            sound_cleareffects: this.clearEffects,
            sound_sounds_menu: this.soundsMenu,
            sound_beats_menu: this.beatsMenu,
            sound_effects_menu: this.effectsMenu,
            sound_setvolumeto: this.setVolume,
            sound_changevolumeby: this.changeVolume,
            sound_volume: this.getVolume,
            sound_control: this.control,
            sound_playfrom: this.playFrom,
            sound_effectvalue: this.getEffectValue,
            sound_duration: this.getDuration,
            sound_isplaying: this.isPlaying,
            sound_soundsorall_menu: this.soundsMenu,
            sound_settag: this.setTag,
            sound_settagvolume: this.setTagVolume,
            sound_changetagvolume: this.changeTagVolume,
            sound_tagvolume: this.getTagVolume,
            sound_tagcontrol: this.tagControl
        };
    }

    getMonitored () {
        return {
            sound_volume: {
                isSpriteSpecific: true,
                getId: targetId => `${targetId}_volume`
            },
            sound_effectvalue: {
                isSpriteSpecific: true,
                getId: (targetId, fields) => getMonitorIdForBlockWithArgs(`${targetId}_effectvalue`, fields)
            }
        };
    }

    playSound (args, util) {
        // Don't return the promise, it's the only difference for AndWait
        this._playSound(args, util);
    }

    playSoundAndWait (args, util) {
        return this._playSound(args, util, STORE_WAITING);
    }

    _playSound (args, util, storeWaiting) {
        const index = this._getSoundIndex(args.SOUND_MENU, util);
        if (index >= 0) {
            const {target} = util;
            const {sprite} = target;
            const {soundId} = sprite.sounds[index];
            if (sprite.soundBank) {
                if (storeWaiting === STORE_WAITING) {
                    this._addWaitingSound(target.id, soundId);
                } else {
                    this._removeWaitingSound(target.id, soundId);
                }
                this._detachOverlapping(sprite.soundBank, target, soundId);
                this._hookTagVolume(sprite.soundBank);
                // 装上暂停要用的那一层（只装一次），见 util/sound-transport
                SoundTransport.track(sprite.soundBank.getSoundPlayer(soundId));
                return sprite.soundBank.playSound(target, soundId);
            }
        }
    }

    _addWaitingSound (targetId, soundId) {
        if (!this.waitingSounds[targetId]) {
            this.waitingSounds[targetId] = new Set();
        }
        this.waitingSounds[targetId].add(soundId);
    }

    _removeWaitingSound (targetId, soundId) {
        if (!this.waitingSounds[targetId]) {
            return;
        }
        this.waitingSounds[targetId].delete(soundId);
    }

    _getSoundIndex (soundName, util) {
        // if the sprite has no sounds, return -1
        const len = util.target.sprite.sounds.length;
        if (len === 0) {
            return -1;
        }

        // look up by name first
        const index = this.getSoundIndexByName(soundName, util);
        if (index !== -1) {
            return index;
        }

        // then try using the sound name as a 1-indexed index
        const oneIndexedIndex = parseInt(soundName, 10);
        if (!isNaN(oneIndexedIndex)) {
            return MathUtil.wrapClamp(oneIndexedIndex - 1, 0, len - 1);
        }

        // could not be found as a name or converted to index, return -1
        return -1;
    }

    getSoundIndexByName (soundName, util) {
        const sounds = util.target.sprite.sounds;
        for (let i = 0; i < sounds.length; i++) {
            if (sounds[i].name === soundName) {
                return i;
            }
        }
        // 完整名之后：`文件夹//短名` 路径、唯一的短名
        const byPath = findIndexByPath(sounds, soundName);
        if (byPath !== -1) return byPath;
        // 精确匹配失败才查别名表：老作品迁移时去掉了名字里的文件夹前缀，写死的旧全名靠它找得到
        const fresh = resolveAlias(this.runtime.treeAliases, 'sound', util.target.originalTargetId, soundName);
        if (fresh !== null && fresh !== soundName) {
            for (let i = 0; i < sounds.length; i++) {
                if (sounds[i].name === fresh) {
                    return i;
                }
            }
        }
        // if there is no sound by that name, return -1
        return -1;
    }

    /**
     * 同一个声音已经在别的角色身上响着的时候，把那一份摘出来让它自己播完。
     *
     * 只在「换了角色」时摘：同一个角色再播一次仍然是从头开始（原版手感，而且
     * `重复执行 [播放声音]` 那种写法不会一秒堆出几十个声部）。
     * @param {SoundBank} bank 这个角色的声音库
     * @param {RenderedTarget} target 现在要播的角色
     * @param {string} soundId 声音
     * @private
     */
    _detachOverlapping (bank, target, soundId) {
        const player = bank.soundPlayers && bank.soundPlayers[soundId];
        if (!player || !player.isPlaying) {
            return;
        }
        const owner = bank.playerTargets.get(soundId);
        if (!owner || owner === target) {
            return;
        }
        if (player._gandiPaused) {
            // 暂停着的声部速率是 0，摘出去就永远播不完了；直接停掉
            player.stop();
            return;
        }
        const taken = player.take();
        let owned = this._detachedPlayers.get(owner);
        if (!owned) {
            owned = new Set();
            this._detachedPlayers.set(owner, owned);
        }
        owned.add(taken);
        // 同时响的声部总数有个上限：上千个 AudioBufferSourceNode 会把音频上下文拖垮，
        // 超了就先停最早的那个。正常作品碰不到。
        if (this._countDetached() > Scratch3SoundBlocks.MAX_DETACHED_PLAYERS) {
            this._stopOldestDetached();
        }
        taken.finished().then(() => {
            owned.delete(taken);
            if (owned.size === 0) {
                this._detachedPlayers.delete(owner);
            }
            taken.dispose();
        });
    }

    /** 现在一共摘出来几个声部。 @return {number} 个数 @private */
    _countDetached () {
        let n = 0;
        this._detachedPlayers.forEach(owned => {
            n += owned.size;
        });
        return n;
    }

    /** 停掉最早摘出来的那个声部。 @private */
    _stopOldestDetached () {
        for (const owned of this._detachedPlayers.values()) {
            for (const player of owned) {
                player.stop();
                return;
            }
        }
    }

    /** 停掉某个角色摘出来的声部；不给角色就全停。 @param {?RenderedTarget} target 角色 @private */
    _stopDetached (target) {
        const stop = owned => owned.forEach(player => player.stop());
        if (target) {
            const owned = this._detachedPlayers.get(target);
            if (owned) {
                stop(owned);
            }
            return;
        }
        this._detachedPlayers.forEach(stop);
    }

    stopAllSounds () {
        this._stopDetached(null);
        if (this.runtime.targets === null) return;
        const allTargets = this.runtime.targets;
        for (let i = 0; i < allTargets.length; i++) {
            this._stopAllSoundsForTarget(allTargets[i]);
        }
    }

    _stopAllSoundsForTarget (target) {
        this._stopDetached(target);
        if (target.sprite.soundBank) {
            target.sprite.soundBank.stopAllSounds(target);
            if (this.waitingSounds[target.id]) {
                this.waitingSounds[target.id].clear();
            }
        }
    }

    _stopWaitingSoundsForTarget (target) {
        if (target.sprite.soundBank) {
            if (this.waitingSounds[target.id]) {
                for (const soundId of this.waitingSounds[target.id].values()) {
                    target.sprite.soundBank.stop(target, soundId);
                }
                this.waitingSounds[target.id].clear();
            }
        }
    }

    /**
     * 这个角色正在用的那些播放器：它最后一次播的（SoundBank 里）加上摘出去自己播完的。
     * @param {!Target} target 角色。
     * @param {?string} soundId 只要这一个声音；null 就是所有声音。
     * @returns {Array<SoundPlayer>} 播放器。
     * @private
     */
    _playersOf (target, soundId) {
        const players = [];
        const bank = target.sprite.soundBank;
        if (bank) {
            bank.playerTargets.forEach((owner, id) => {
                if (owner === target && (soundId === null || id === soundId)) {
                    const player = bank.soundPlayers[id];
                    if (player) players.push(player);
                }
            });
        }
        const detached = this._detachedPlayers.get(target);
        if (detached) {
            detached.forEach(player => {
                if (soundId === null || player.id === soundId) players.push(player);
            });
        }
        return players;
    }

    /**
     * 声音下拉的值落到哪个 soundId 上；「所有声音」是 null，找不到是 undefined。
     * @param {!Target} target 角色。
     * @param {*} sound 下拉的值。
     * @returns {?string|undefined} soundId。
     * @private
     */
    _soundIdOf (target, sound) {
        if (sound === ALL_SOUNDS) return null;
        const index = this._getSoundIndex(sound, {target});
        return index >= 0 ? target.sprite.sounds[index].soundId : undefined;
    }

    control (args, util) {
        this._control(util.target, args.ACTION, args.SOUND_MENU);
    }

    /**
     * 「[停止 / 暂停 / 继续] [声音]」。
     * @param {!Target} target 角色。
     * @param {string} action stop / pause / resume。
     * @param {*} sound 声音下拉的值，`_all_` 是所有声音。
     */
    _control (target, action, sound) { // used by compiler
        const soundId = this._soundIdOf(target, sound);
        if (soundId === undefined) return;
        if (action === 'stop') {
            if (soundId === null) {
                this._stopAllSoundsForTarget(target);
                return;
            }
            this._playersOf(target, soundId).forEach(player => player.stop());
            this._removeWaitingSound(target.id, soundId);
            return;
        }
        const step = action === 'pause' ? SoundTransport.pause : SoundTransport.resume;
        this._playersOf(target, soundId).forEach(step);
    }

    playFrom (args, util) {
        this._playFrom(util.target, args.SOUND_MENU, Cast.toNumber(args.SECONDS));
    }

    /**
     * 播放声音，从第 seconds 秒开始，不等待。超出声音长度就不播。
     * @param {!Target} target 角色。
     * @param {*} sound 声音下拉的值。
     * @param {number} seconds 从第几秒开始。
     */
    _playFrom (target, sound, seconds) { // used by compiler
        const index = this._getSoundIndex(sound, {target});
        if (index < 0) return;
        const {sprite} = target;
        const bank = sprite.soundBank;
        if (!bank) return;
        const {soundId} = sprite.sounds[index];
        const player = bank.getSoundPlayer(soundId);
        if (!player || !player.buffer) return;
        const offset = Math.max(0, seconds);
        if (!(offset < player.buffer.duration)) return;

        this._removeWaitingSound(target.id, soundId);
        this._detachOverlapping(bank, target, soundId);
        this._hookTagVolume(bank);
        // 下面四句是 SoundBank.playSound 在 player.play() 之前做的事
        const effects = bank.getSoundEffects(soundId);
        if (bank.playerTargets.get(soundId) !== target) {
            player.stop();
        }
        bank.playerTargets.set(soundId, target);
        effects.addSoundPlayer(player);
        effects.setEffectsFromTarget(target);
        player.connect(effects);
        SoundTransport.playFrom(player, offset);
    }

    getEffectValue (args, util) {
        return this._getEffectValue(util.target, args.EFFECT);
    }

    _getEffectValue (target, effect) { // used by compiler
        const effects = this._getSoundState(target).effects;
        const name = Cast.toString(effect).toLowerCase();
        return Object.prototype.hasOwnProperty.call(effects, name) ? effects[name] : 0;
    }

    getDuration (args, util) {
        return this._getDuration(util.target, args.SOUND_MENU);
    }

    /**
     * 声音有多长，单位秒。
     * @param {!Target} target 角色。
     * @param {*} sound 声音下拉的值。
     * @returns {number} 秒。
     */
    _getDuration (target, sound) { // used by compiler
        const index = this._getSoundIndex(sound, {target});
        if (index < 0) return 0;
        const soundInfo = target.sprite.sounds[index];
        if (soundInfo.sampleCount && soundInfo.rate) {
            return soundInfo.sampleCount / soundInfo.rate;
        }
        const bank = target.sprite.soundBank;
        const player = bank && bank.soundPlayers[soundInfo.soundId];
        return player && player.buffer ? player.buffer.duration : 0;
    }

    isPlaying (args, util) {
        return this._isPlaying(util.target, args.SOUND_MENU);
    }

    /**
     * 这个角色的某个声音（或者任意一个）正在出声吗。暂停着的不算。
     * @param {!Target} target 角色。
     * @param {*} sound 声音下拉的值，`_all_` 是任意声音。
     * @returns {boolean} 正在出声。
     */
    _isPlaying (target, sound) { // used by compiler
        const soundId = this._soundIdOf(target, sound);
        if (soundId === undefined) return false;
        return this._playersOf(target, soundId).some(SoundTransport.isAudible);
    }

    setEffect (args, util) {
        return this._updateEffect(args, util, false);
    }

    changeEffect (args, util) {
        return this._updateEffect(args, util, true);
    }

    _updateEffect (args, util, change) {
        this._updateEffectOf(util.target, Cast.toString(args.EFFECT).toLowerCase(), args.VALUE, change);
    }

    /**
     * 「将音效设为 / 增加」的本体，解释器和编译产物共用这一份（编译器把这两块编成直接调它，
     * 不再走兼容层：一块音效积木就能让整段脚本变成生成器、所在的自制积木不能内联）。
     * @param {!Target} target 角色。
     * @param {string} effect 已经转成小写的音效名。
     * @param {*} rawValue 输入的原值，和兼容层交给积木的一样，这里按 Cast.toNumber 转。
     * @param {boolean} change true 是「增加」，false 是「设为」。
     */
    _updateEffectOf (target, effect, rawValue, change) { // used by compiler
        const value = Cast.toNumber(rawValue);
        const soundState = this._getSoundState(target);
        if (!Object.prototype.hasOwnProperty.call(soundState.effects, effect)) return;

        if (change) {
            soundState.effects[effect] += value;
        } else {
            soundState.effects[effect] = value;
        }

        // 音效范围按放宽的那一档来：原版把音高卡在 ±360，没有道理
        const {min, max} = Scratch3SoundBlocks.LARGER_EFFECT_RANGE[effect];
        soundState.effects[effect] = MathUtil.clamp(soundState.effects[effect], min, max);

        this._syncEffectsForTarget(target);

        // Requesting a redraw makes sure that "forever: change pitch by 1" still work but without
        // yielding unnecessarily in other cases
        this.runtime.requestRedraw();
    }

    _syncEffectsForTarget (target) {
        if (!target || !target.sprite.soundBank) return;
        target.soundEffects = this._getSoundState(target).effects;

        this._hookTagVolume(target.sprite.soundBank);
        target.sprite.soundBank.setEffects(target);
    }

    clearEffects (args, util) {
        this._clearEffectsForTarget(util.target);
    }

    _clearEffectsForTarget (target) {
        const soundState = this._getSoundState(target);
        for (const effect in soundState.effects) {
            if (!Object.prototype.hasOwnProperty.call(soundState.effects, effect)) continue;
            soundState.effects[effect] = 0;
        }
        this._syncEffectsForTarget(target);
    }

    _clearEffectsForAllTargets () {
        if (this.runtime.targets === null) return;
        const allTargets = this.runtime.targets;
        for (let i = 0; i < allTargets.length; i++) {
            this._clearEffectsForTarget(allTargets[i]);
        }
    }

    setVolume (args, util) {
        const volume = Cast.toNumber(args.VOLUME);
        return this._updateVolume(volume, util);
    }

    changeVolume (args, util) {
        const volume = Cast.toNumber(args.VOLUME) + util.target.volume;
        return this._updateVolume(volume, util);
    }

    _updateVolume (volume, util) {
        this._applyVolume(util.target, volume);
    }

    /**
     * 编译产物的「将音量设为 / 增加」（见 _updateEffectOf）。和 setVolume / changeVolume 逐条相同：
     * 增加是 Cast.toNumber(输入) + target.volume，target.volume 不转换。
     * @param {!Target} target 角色。
     * @param {*} rawValue 输入的原值。
     * @param {boolean} change true 是「增加」，false 是「设为」。
     */
    _setVolumeOf (target, rawValue, change) { // used by compiler
        let volume = Cast.toNumber(rawValue);
        if (change) volume = volume + target.volume;
        this._applyVolume(target, volume);
    }

    /**
     * 写音量：夹到 0–100，同步到声音效果链。
     * @param {!Target} target 角色。
     * @param {number} volume 新音量。
     */
    _applyVolume (target, volume) {
        volume = MathUtil.clamp(volume, 0, 100);
        target.volume = volume;
        this._syncEffectsForTarget(target);
        this.runtime.requestRedraw();
    }

    getVolume (args, util) {
        return util.target.volume;
    }

    /* 声音标签（反馈 #602）-------------------------------------------------
     *
     * 标签记在声音对象上（`sound.tags`，字符串数组，跟着作品存），角色和它的克隆体共用。
     * 比较时不分大小写、去掉首尾空格，和广播名一样。按标签设的音量是全作品一份的
     * （`_tagVolumes`），和角色自己的音量相乘：实际音量 = 角色音量 × 每个标签的音量。
     * 一个声音有几个标签就乘几次。
     *
     * 乘法挂在 scratch-audio 每个声音的效果链上（`_hookTagVolume`）：效果链从角色读音量的
     * 那一步换成读「角色音量 × 标签音量」，于是开始播放、改角色音量、改标签音量三条路
     * 都走同一处，正在响的声音也立刻跟着变。
     */

    /**
     * 标签名的比较键：去掉首尾空格、转小写。
     * @param {*} tag 标签。
     * @returns {string} 键，空串表示没有标签。
     */
    static tagKey (tag) {
        return Cast.toString(tag).trim()
            .toLowerCase();
    }

    /**
     * 声音有没有这个标签。
     * @param {object} sound 声音对象。
     * @param {string} key tagKey 的结果。
     * @returns {boolean} 有。
     */
    static soundHasTag (sound, key) {
        return Array.isArray(sound.tags) && sound.tags.some(tag => Scratch3SoundBlocks.tagKey(tag) === key);
    }

    setTag (args, util) {
        this._setTag(util.target, args.SOUND_MENU, args.ACTION, args.TAG);
    }

    /**
     * 「给声音 [ ] [添加 / 移除] 标签 [ ]」。
     *
     * 数组整份换掉而不是就地改：复制角色、复制声音时声音对象是浅拷贝，就地改会改到另一份上。
     * @param {!Target} target 角色。
     * @param {*} sound 声音下拉的值，`_all_` 是这个角色的所有声音。
     * @param {string} action add / remove。
     * @param {*} tag 标签。
     */
    _setTag (target, sound, action, tag) { // used by compiler
        const name = Cast.toString(tag).trim();
        if (!name) return;
        const key = name.toLowerCase();
        let sounds;
        if (sound === ALL_SOUNDS) {
            sounds = target.sprite.sounds;
        } else {
            const index = this._getSoundIndex(sound, {target});
            if (index < 0) return;
            sounds = [target.sprite.sounds[index]];
        }
        let changed = false;
        for (const item of sounds) {
            const has = Scratch3SoundBlocks.soundHasTag(item, key);
            if (action === 'remove') {
                if (!has) continue;
                const rest = item.tags.filter(one => Scratch3SoundBlocks.tagKey(one) !== key);
                if (rest.length) {
                    item.tags = rest;
                } else {
                    delete item.tags;
                }
                changed = true;
            } else if (!has) {
                item.tags = (Array.isArray(item.tags) ? item.tags : []).concat([name]);
                changed = true;
            }
        }
        // 正在响的声音换了标签，音量要跟着变
        if (changed && this._tagVolumes.size) this._refreshTagVolumes();
    }

    setTagVolume (args) {
        this._setTagVolume(args.TAG, Cast.toNumber(args.VOLUME));
    }

    changeTagVolume (args) {
        this._changeTagVolume(args.TAG, Cast.toNumber(args.VOLUME));
    }

    /**
     * 「将标签 [ ] 的音量增加 ( )」。
     * @param {*} tag 标签。
     * @param {number} delta 增加多少。
     */
    _changeTagVolume (tag, delta) { // used by compiler
        this._setTagVolume(tag, this._getTagVolume(tag) + Cast.toNumber(delta));
    }

    /**
     * 「将标签 [ ] 的音量设为 ( ) %」。0–100，和角色音量一样夹住。
     * @param {*} tag 标签。
     * @param {number} volume 音量。
     */
    _setTagVolume (tag, volume) { // used by compiler
        const key = Scratch3SoundBlocks.tagKey(tag);
        if (!key) return;
        const value = MathUtil.clamp(Cast.toNumber(volume), 0, 100);
        if (value === this._getTagVolume(key)) return;
        if (value === 100) {
            this._tagVolumes.delete(key);
        } else {
            this._tagVolumes.set(key, value);
        }
        this._refreshTagVolumes();
        // 和「将音量设为」一样：让「重复执行 [将标签音量增加 1]」这类写法每帧让出一次
        this.runtime.requestRedraw();
    }

    getTagVolume (args) {
        return this._getTagVolume(args.TAG);
    }

    /**
     * 「标签 [ ] 的音量」。没设过的标签是 100。
     * @param {*} tag 标签。
     * @returns {number} 音量。
     */
    _getTagVolume (tag) { // used by compiler
        const value = this._tagVolumes.get(Scratch3SoundBlocks.tagKey(tag));
        return typeof value === 'number' ? value : 100;
    }

    tagControl (args) {
        this._tagControl(args.TAG, args.ACTION);
    }

    /**
     * 「让标签 [ ] 的声音 [停止 / 暂停 / 继续]」：所有角色（含克隆体）身上带这个标签的声音。
     * @param {*} tag 标签。
     * @param {string} action stop / pause / resume。
     */
    _tagControl (tag, action) { // used by compiler
        const key = Scratch3SoundBlocks.tagKey(tag);
        if (!key || !this.runtime.targets) return;
        const step = action === 'pause' ? SoundTransport.pause :
            action === 'resume' ? SoundTransport.resume : null;
        for (const target of this.runtime.targets) {
            const sounds = target.sprite && target.sprite.sounds;
            if (!sounds) continue;
            for (const sound of sounds) {
                if (!Scratch3SoundBlocks.soundHasTag(sound, key)) continue;
                const players = this._playersOf(target, sound.soundId);
                if (step) {
                    players.forEach(step);
                } else {
                    players.forEach(player => player.stop());
                    this._removeWaitingSound(target.id, sound.soundId);
                }
            }
        }
    }

    /** 清掉按标签设的音量（绿旗、换作品）。 @private */
    _resetTagVolumes () {
        if (!this._tagVolumes.size) return;
        this._tagVolumes.clear();
        this._refreshTagVolumes();
    }

    /**
     * 这个角色播这个声音时，标签让音量乘几。
     * @param {!Target} target 角色。
     * @param {string} soundId 声音。
     * @returns {number} 0–1 的倍数。
     * @private
     */
    _tagGainOf (target, soundId) {
        if (!this._tagVolumes.size || !target || !target.sprite) return 1;
        const sound = target.sprite.sounds.find(item => item.soundId === soundId);
        if (!sound || !Array.isArray(sound.tags)) return 1;
        let gain = 1;
        const seen = new Set();
        for (const tag of sound.tags) {
            const key = Scratch3SoundBlocks.tagKey(tag);
            if (seen.has(key)) continue;
            seen.add(key);
            const value = this._tagVolumes.get(key);
            if (typeof value === 'number') gain *= value / 100;
        }
        return gain;
    }

    /**
     * 让声音库的每条效果链读音量时乘上标签音量。每个声音库只装一次。
     *
     * 效果链是 SoundBank 按 soundId 懒建的（getSoundEffects），所以包的是 getSoundEffects：
     * 拿出来的链第一次经过这里时换掉它的 setEffectsFromTarget。不能先按角色音量设一遍再改：
     * 两次都是 25ms 的渐变，中间会冒一下原音量。
     * @param {?SoundBank} bank 声音库。
     * @private
     */
    _hookTagVolume (bank) {
        if (!bank || bank._gandiTagVolume || typeof bank.getSoundEffects !== 'function') return;
        bank._gandiTagVolume = true;
        const blocks = this;
        const getSoundEffects = bank.getSoundEffects;
        bank.getSoundEffects = function (soundId) {
            const chain = getSoundEffects.call(this, soundId);
            if (chain && !chain._gandiTagVolume && typeof chain.setEffectsFromTarget === 'function') {
                chain._gandiTagVolume = true;
                const setFromTarget = chain.setEffectsFromTarget;
                chain.setEffectsFromTarget = function (target) {
                    const gain = blocks._tagGainOf(target, soundId);
                    if (gain === 1) return setFromTarget.call(this, target);
                    const view = {volume: target.volume * gain};
                    if ('soundEffects' in target) view.soundEffects = target.soundEffects;
                    return setFromTarget.call(this, view);
                };
            }
            return chain;
        };
    }

    /** 标签音量变了：所有角色正在用的效果链按新的倍数重设一遍。 @private */
    _refreshTagVolumes () {
        if (!this.runtime.targets) return;
        for (const target of this.runtime.targets) {
            const bank = target.sprite && target.sprite.soundBank;
            if (!bank) continue;
            this._hookTagVolume(bank);
            bank.setEffects(target);
        }
    }

    soundsMenu (args) {
        return args.SOUND_MENU;
    }

    beatsMenu (args) {
        return args.BEATS;
    }

    effectsMenu (args) {
        return args.EFFECT;
    }
}

module.exports = Scratch3SoundBlocks;
