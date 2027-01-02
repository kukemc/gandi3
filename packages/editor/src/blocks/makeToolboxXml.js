/*
 * The palette's contents, block by block.
 *
 * Copied from 2.0's lib/make-toolbox-xml.js, which is where the real list
 * lives: what gandi-blocks compiles in as its default toolbox is a sample, and
 * a sample is missing things -- the say blocks among them.  Two edits: the
 * category icons are left out, because buildToolboxXml tints its own for the
 * theme, and the translator is looked up when it is called rather than
 * imported, because Blockly is loaded as a script here.
 *
 * The costume, backdrop and sound names it is given are what makes the
 * dropdowns in "switch costume to" and "play sound" show the sprite that is
 * being edited -- see toolbox.ts, which decides whose they are.
 */

/** Blockly's own message table, which is not there until Blockly is. */
import {enhancedBlocksOn} from './enhancedBlocks';
import {toolboxSectionName} from './toolboxSections';

const translate = (id, fallback) => {
    const blockly = window.Blockly;
    /*
     * 先读 Blockly.Msg：主题改字盖在那上面（blocks/blockText.ts），语言包原表里读不到 ——
     * 「你好！」「你叫什么名字？」这些参数初始值在主题里改了不生效。
     */
    const own = blockly && blockly.Msg && blockly.Msg[id];
    if (own) {
        return own;
    }
    const translated = blockly && blockly.ScratchMsgs &&
        blockly.ScratchMsgs.translate(id, fallback);
    return translated || fallback;
};

/**
 * 「原版增强」开着吗（设置里的开关，默认关）。
 *
 * 补全的核心积木（docs/features/core-blocks.md）只在开着时进积木栏：用到它们的作品原版
 * Scratch 打不开。原有积木下拉里新加的几项由 enhancedBlocks.ts 藏。
 * @returns {boolean} 开着。
 */
const enhanced = () => enhancedBlocksOn();

const categorySeparator = '<sep gap="36"/>';

const blockSeparator = '<sep gap="36"/>'; // At default scale, about 28px

/**
 * 一节可以折叠的积木：一条标题，管到下一个分隔或下一条标题为止（规则见 foldGroups.ts）。
 * 一节里面不要再放分隔，放了这一节就在那儿断掉。
 *
 * 原版就有的那几组默认展开；原版增强新加的默认折起，开了增强也不至于把常用的积木挤到
 * 下面好几屏去。
 * @param {string} key 哪一节，标题在 toolboxSections.ts。
 * @param {boolean} closed 默认折起。
 * @returns {string} 一条 `<label>`。
 */
const section = (key, closed) =>
    `<label text="${xmlEscape(toolboxSectionName(key))}|${closed ? 'fold-closed' : 'fold'}"></label>`;

/* eslint-disable no-unused-vars */
const motion = function (isInitialSetup, isStage, targetId) {
    const stageSelected = translate(
        'MOTION_STAGE_SELECTED',
        'Stage selected: no motion blocks'
    );
    return `
    <category
        name="%{BKY_CATEGORY_MOTION}"
        id="motion" colour="#4C97FF"
        secondaryColour="#3373CC"
    >
        ${isStage ? `
        <label text="${stageSelected}"></label>
        ` : `
        <block type="motion_movesteps">
            <value name="STEPS">
                <shadow type="math_number">
                    <field name="NUM">10</field>
                </shadow>
            </value>
        </block>
        <block type="motion_movegrids">
            <value name="GRIDS">
                <shadow type="math_number">
                    <field name="NUM">1</field>
                </shadow>
            </value>
        </block>
        ${enhanced() ? `
        <block type="motion_moveindirection">
            <value name="DIRECTION">
                <shadow type="math_angle">
                    <field name="NUM">90</field>
                </shadow>
            </value>
            <value name="STEPS">
                <shadow type="math_number">
                    <field name="NUM">10</field>
                </shadow>
            </value>
        </block>
        <block type="motion_changexyby">
            <value name="DX">
                <shadow type="math_number">
                    <field name="NUM">10</field>
                </shadow>
            </value>
            <value name="DY">
                <shadow type="math_number">
                    <field name="NUM">10</field>
                </shadow>
            </value>
        </block>
        ` : ''}
        <block type="motion_turnright">
            <value name="DEGREES">
                <shadow type="math_number">
                    <field name="NUM">15</field>
                </shadow>
            </value>
        </block>
        <block type="motion_turnleft">
            <value name="DEGREES">
                <shadow type="math_number">
                    <field name="NUM">15</field>
                </shadow>
            </value>
        </block>
        ${blockSeparator}
        <block type="motion_goto">
            <value name="TO">
                <shadow type="motion_goto_menu">
                </shadow>
            </value>
        </block>
        <block type="motion_gotoxy">
            <value name="X">
                <shadow id="movex" type="math_number">
                    <field name="NUM">0</field>
                </shadow>
            </value>
            <value name="Y">
                <shadow id="movey" type="math_number">
                    <field name="NUM">0</field>
                </shadow>
            </value>
        </block>
        <block type="motion_glideto" id="motion_glideto">
            <value name="SECS">
                <shadow type="math_number">
                    <field name="NUM">1</field>
                </shadow>
            </value>
            <value name="TO">
                <shadow type="motion_glideto_menu">
                </shadow>
            </value>
        </block>
        <block type="motion_glidesecstoxy">
            <value name="SECS">
                <shadow type="math_number">
                    <field name="NUM">1</field>
                </shadow>
            </value>
            <value name="X">
                <shadow id="glidex" type="math_number">
                    <field name="NUM">0</field>
                </shadow>
            </value>
            <value name="Y">
                <shadow id="glidey" type="math_number">
                    <field name="NUM">0</field>
                </shadow>
            </value>
        </block>
        ${blockSeparator}
        <block type="motion_pointindirection">
            <value name="DIRECTION">
                <shadow type="math_angle">
                    <field name="NUM">90</field>
                </shadow>
            </value>
        </block>
        <block type="motion_pointtowards">
            <value name="TOWARDS">
                <shadow type="motion_pointtowards_menu">
                </shadow>
            </value>
        </block>
        ${blockSeparator}
        ${section('position', false)}
        <block type="motion_changexby">
            <value name="DX">
                <shadow type="math_number">
                    <field name="NUM">10</field>
                </shadow>
            </value>
        </block>
        <block type="motion_setx">
            <value name="X">
                <shadow id="setx" type="math_number">
                    <field name="NUM">0</field>
                </shadow>
            </value>
        </block>
        <block type="motion_changeyby">
            <value name="DY">
                <shadow type="math_number">
                    <field name="NUM">10</field>
                </shadow>
            </value>
        </block>
        <block type="motion_sety">
            <value name="Y">
                <shadow id="sety" type="math_number">
                    <field name="NUM">0</field>
                </shadow>
            </value>
        </block>
        ${blockSeparator}
        <block type="motion_ifonedgebounce"/>
        ${blockSeparator}
        <block type="motion_setrotationstyle"/>
        ${enhanced() ? `
        ${section('rotation', true)}
        <block type="motion_setrotationcenteroffset">
                <value name="X">
                    <shadow type="math_number">
                        <field name="NUM">0</field>
                    </shadow>
                </value>
                <value name="Y">
                    <shadow type="math_number">
                        <field name="NUM">0</field>
                    </shadow>
                </value>
        </block>
        <block id="${targetId}_rotationcenteroffset" type="motion_rotationcenteroffset"/>
        <block id="${targetId}_rotationstyle" type="motion_rotationstyle"/>
        <block id="${targetId}_isrotationstyle" type="motion_isrotationstyle"/>
        ` : ''}
        ${blockSeparator}
        <block id="${targetId}_xposition" type="motion_xposition"/>
        <block id="${targetId}_yposition" type="motion_yposition"/>
        <block id="${targetId}_direction" type="motion_direction"/>
        ${enhanced() ? `
        ${blockSeparator}
        <block type="motion_directionbetween">
            <value name="X1">
                <shadow type="math_number">
                    <field name="NUM">0</field>
                </shadow>
            </value>
            <value name="Y1">
                <shadow type="math_number">
                    <field name="NUM">0</field>
                </shadow>
            </value>
            <value name="X2">
                <shadow type="math_number">
                    <field name="NUM">100</field>
                </shadow>
            </value>
            <value name="Y2">
                <shadow type="math_number">
                    <field name="NUM">100</field>
                </shadow>
            </value>
        </block>
        <block type="motion_distancebetween">
            <value name="X1">
                <shadow type="math_number">
                    <field name="NUM">0</field>
                </shadow>
            </value>
            <value name="Y1">
                <shadow type="math_number">
                    <field name="NUM">0</field>
                </shadow>
            </value>
            <value name="X2">
                <shadow type="math_number">
                    <field name="NUM">100</field>
                </shadow>
            </value>
            <value name="Y2">
                <shadow type="math_number">
                    <field name="NUM">100</field>
                </shadow>
            </value>
        </block>
        ${section('follow', true)}
        <block type="motion_follow">
            <value name="TO">
                <shadow type="motion_follow_menu"/>
            </value>
            <value name="DX">
                <shadow type="math_number">
                    <field name="NUM">0</field>
                </shadow>
            </value>
            <value name="DY">
                <shadow type="math_number">
                    <field name="NUM">0</field>
                </shadow>
            </value>
        </block>
        <block type="motion_unfollow"/>
        ` : ''}`}
        ${categorySeparator}
    </category>
    `;
};

const xmlEscape = function (unsafe) {
    return unsafe.replace(/[<>&'"]/g, c => {
        switch (c) {
        case '<': return '&lt;';
        case '>': return '&gt;';
        case '&': return '&amp;';
        case '\'': return '&apos;';
        case '"': return '&quot;';
        }
    });
};

const looks = function (isInitialSetup, isStage, targetId, costumeName, backdropName) {
    const hello = translate('LOOKS_HELLO', 'Hello!');
    const hmm = translate('LOOKS_HMM', 'Hmm...');
    return `
    <category
        name="%{BKY_CATEGORY_LOOKS}"
        id="looks"
        colour="#9966FF"
        secondaryColour="#774DCB"
    >
        ${isStage ? '' : `
        <block type="looks_sayforsecs">
            <value name="MESSAGE">
                <shadow type="text">
                    <field name="TEXT">${hello}</field>
                </shadow>
            </value>
            <value name="SECS">
                <shadow type="math_number">
                    <field name="NUM">2</field>
                </shadow>
            </value>
        </block>
        <block type="looks_say">
            <value name="MESSAGE">
                <shadow type="text">
                    <field name="TEXT">${hello}</field>
                </shadow>
            </value>
        </block>
        <block type="looks_thinkforsecs">
            <value name="MESSAGE">
                <shadow type="text">
                    <field name="TEXT">${hmm}</field>
                </shadow>
            </value>
            <value name="SECS">
                <shadow type="math_number">
                    <field name="NUM">2</field>
                </shadow>
            </value>
        </block>
        <block type="looks_think">
            <value name="MESSAGE">
                <shadow type="text">
                    <field name="TEXT">${hmm}</field>
                </shadow>
            </value>
        </block>
        ${enhanced() ? `
        ${section('bubble', true)}
        <block type="looks_setbubblestyle"/>
        <block type="looks_setbubblecolor">
            <value name="COLOR">
                <shadow type="colour_picker">
                    <field name="COLOUR">#ffffff</field>
                </shadow>
            </value>
        </block>
        ` : ''}
        ${blockSeparator}
        `}
        ${isStage ? `
            <block type="looks_switchbackdropto">
                <value name="BACKDROP">
                    <shadow type="looks_backdrops">
                        <field name="BACKDROP">${backdropName}</field>
                    </shadow>
                </value>
            </block>
            <block type="looks_switchbackdroptoandwait">
                <value name="BACKDROP">
                    <shadow type="looks_backdrops">
                        <field name="BACKDROP">${backdropName}</field>
                    </shadow>
                </value>
            </block>
            <block type="looks_nextbackdrop"/>
            ${enhanced() ? '<block type="looks_previousbackdrop"/>' : ''}
        ` : `
            <block id="${targetId}_switchcostumeto" type="looks_switchcostumeto">
                <value name="COSTUME">
                    <shadow type="looks_costume">
                        <field name="COSTUME">${costumeName}</field>
                    </shadow>
                </value>
            </block>
            <block type="looks_nextcostume"/>
            ${enhanced() ? '<block type="looks_previouscostume"/>' : ''}
            <block type="looks_switchbackdropto">
                <value name="BACKDROP">
                    <shadow type="looks_backdrops">
                        <field name="BACKDROP">${backdropName}</field>
                    </shadow>
                </value>
            </block>
            <block type="looks_nextbackdrop"/>
            ${enhanced() ? '<block type="looks_previousbackdrop"/>' : ''}
            ${blockSeparator}
            ${section('size', false)}
            <block type="looks_changesizeby">
                <value name="CHANGE">
                    <shadow type="math_number">
                        <field name="NUM">10</field>
                    </shadow>
                </value>
            </block>
            <block type="looks_setsizeto">
                <value name="SIZE">
                    <shadow type="math_number">
                        <field name="NUM">100</field>
                    </shadow>
                </value>
            </block>
            ${enhanced() ? `
            ${section('stretch', true)}
            <block type="looks_changestretchx">
                <value name="DX">
                    <shadow type="math_number">
                        <field name="NUM">10</field>
                    </shadow>
                </value>
            </block>
            <block type="looks_setstretchx">
                <value name="X">
                    <shadow type="math_number">
                        <field name="NUM">100</field>
                    </shadow>
                </value>
            </block>
            <block type="looks_changestretchy">
                <value name="DY">
                    <shadow type="math_number">
                        <field name="NUM">10</field>
                    </shadow>
                </value>
            </block>
            <block type="looks_setstretchy">
                <value name="Y">
                    <shadow type="math_number">
                        <field name="NUM">100</field>
                    </shadow>
                </value>
            </block>
            <block id="${targetId}_stretch" type="looks_stretch"/>
            ` : ''}
        `}
        ${blockSeparator}
        ${section('effects', false)}
        <block type="looks_changeeffectby">
            <value name="CHANGE">
                <shadow type="math_number">
                    <field name="NUM">25</field>
                </shadow>
            </value>
        </block>
        <block type="looks_seteffectto">
            <value name="VALUE">
                <shadow type="math_number">
                    <field name="NUM">0</field>
                </shadow>
            </value>
        </block>
        <block type="looks_cleargraphiceffects"/>
        ${enhanced() ? `
        <block id="${targetId}_effectvalue" type="looks_effectvalue"/>
        ` : ''}
        ${blockSeparator}
        ${isStage ? '' : `
            <block type="looks_show"/>
            <block type="looks_hide"/>
        ${blockSeparator}
            <block type="looks_gotofrontback"/>
            <block type="looks_goforwardbackwardlayers">
                <value name="NUM">
                    <shadow type="math_integer">
                        <field name="NUM">1</field>
                    </shadow>
                </value>
            </block>
            ${enhanced() ? `
            ${section('visibility', true)}
            <block type="looks_gotolayer">
                <value name="LAYER">
                    <shadow type="math_integer">
                        <field name="NUM">1</field>
                    </shadow>
                </value>
            </block>
            <block id="${targetId}_visible" type="looks_visible"/>
            <block id="${targetId}_layer" type="looks_layer"/>
            ` : ''}
            ${blockSeparator}
        `}
        ${isStage ? `
            <block id="backdropnumbername" type="looks_backdropnumbername"/>
            ${enhanced() ? `
            ${section('backdropInfo', true)}
            <block type="looks_costumeinfo">
                <value name="COSTUME">
                    <shadow type="looks_costumeinfo_menu">
                        <field name="COSTUME">_current_</field>
                    </shadow>
                </value>
            </block>
            <!-- id 要和角色那一份分开：积木栏按 id 记下拉选了什么，同 id 会把「背景」带到角色的积木栏里 -->
            <block id="costumecount_backdrop" type="looks_costumecount">
                <field name="TYPE">backdrop</field>
            </block>
            ` : ''}
        ` : `
            <block id="${targetId}_costumenumbername" type="looks_costumenumbername"/>
            <block id="backdropnumbername" type="looks_backdropnumbername"/>
            <block id="${targetId}_size" type="looks_size"/>
            ${enhanced() ? `
            ${section('costumeInfo', true)}
            <block type="looks_costumeinfo">
                <value name="COSTUME">
                    <shadow type="looks_costumeinfo_menu">
                        <field name="COSTUME">_current_</field>
                    </shadow>
                </value>
            </block>
            <block id="costumecount_costume" type="looks_costumecount"/>
            ` : ''}
        `}
        ${enhanced() ? `
        ${section('video', true)}
        <block type="looks_whenvideoends"><field name="VIDEO">_any_</field></block>
        <block type="looks_playvideo"><value name="VIDEO"><shadow type="looks_videomenu"><field name="VIDEO">_current_</field></shadow></value></block>
        <block type="looks_playvideountildone"><value name="VIDEO"><shadow type="looks_videomenu"><field name="VIDEO">_current_</field></shadow></value></block>
        <block type="looks_loopvideo"><value name="VIDEO"><shadow type="looks_videomenu"><field name="VIDEO">_current_</field></shadow></value></block>
        <block type="looks_videocontrol"><field name="ACTION">pause</field><value name="VIDEO"><shadow type="looks_videomenu"><field name="VIDEO">_current_</field></shadow></value></block>
        <block type="looks_seekvideo"><value name="VIDEO"><shadow type="looks_videomenu"><field name="VIDEO">_current_</field></shadow></value><value name="SECS"><shadow type="math_number"><field name="NUM">0</field></shadow></value></block>
        <block type="looks_setvideo"><value name="VIDEO"><shadow type="looks_videomenu"><field name="VIDEO">_current_</field></shadow></value><field name="PROPERTY">speed</field><value name="VALUE"><shadow type="math_number"><field name="NUM">100</field></shadow></value></block>
        <block type="looks_videoinfo"><value name="VIDEO"><shadow type="looks_videomenu"><field name="VIDEO">_current_</field></shadow></value><field name="PROPERTY">time</field></block>
        <block type="looks_videoisplaying"><value name="VIDEO"><shadow type="looks_videomenu"><field name="VIDEO">_current_</field></shadow></value></block>
        ` : ''}
        ${categorySeparator}
    </category>
    `;
};

const sound = function (isInitialSetup, isStage, targetId, soundName) {
    // 声音标签那几块的默认标签（#602）；文字会进作品，跟着界面语言取一次
    const tagName = xmlEscape(translate('SOUND_TAG_DEFAULT', 'music'));
    return `
    <category
        name="%{BKY_CATEGORY_SOUND}"
        id="sound"
        colour="#D65CD6"
        secondaryColour="#BD42BD"
    >
        <block id="${targetId}_sound_playuntildone" type="sound_playuntildone">
            <value name="SOUND_MENU">
                <shadow type="sound_sounds_menu">
                    <field name="SOUND_MENU">${soundName}</field>
                </shadow>
            </value>
        </block>
        <block id="${targetId}_sound_play" type="sound_play">
            <value name="SOUND_MENU">
                <shadow type="sound_sounds_menu">
                    <field name="SOUND_MENU">${soundName}</field>
                </shadow>
            </value>
        </block>
        <block type="sound_stopallsounds"/>
        ${enhanced() ? `
        ${section('playback', true)}
        <block type="sound_control">
            <field name="ACTION">pause</field>
            <value name="SOUND_MENU">
                <shadow type="sound_soundsorall_menu">
                    <field name="SOUND_MENU">_all_</field>
                </shadow>
            </value>
        </block>
        <block type="sound_playfrom">
            <value name="SOUND_MENU">
                <shadow type="sound_sounds_menu">
                    <field name="SOUND_MENU">${soundName}</field>
                </shadow>
            </value>
                <value name="SECONDS">
                    <shadow type="math_number">
                        <field name="NUM">1</field>
                    </shadow>
                </value>
        </block>
        ` : ''}
        ${blockSeparator}
        ${section('soundEffects', false)}
        <block type="sound_changeeffectby">
            <value name="VALUE">
                <shadow type="math_number">
                    <field name="NUM">10</field>
                </shadow>
            </value>
        </block>
        <block type="sound_seteffectto">
            <value name="VALUE">
                <shadow type="math_number">
                    <field name="NUM">100</field>
                </shadow>
            </value>
        </block>
        <block type="sound_cleareffects"/>
        ${enhanced() ? `
        <block id="${targetId}_effectvalue_sound" type="sound_effectvalue"/>
        ` : ''}
        ${blockSeparator}
        ${section('volume', false)}
        <block type="sound_changevolumeby">
            <value name="VOLUME">
                <shadow type="math_number">
                    <field name="NUM">-10</field>
                </shadow>
            </value>
        </block>
        <block type="sound_setvolumeto">
            <value name="VOLUME">
                <shadow type="math_number">
                    <field name="NUM">100</field>
                </shadow>
            </value>
        </block>
        <block id="${targetId}_volume" type="sound_volume"/>
        ${enhanced() ? `
        ${section('soundInfo', true)}
        <block type="sound_duration">
            <value name="SOUND_MENU">
                <shadow type="sound_sounds_menu">
                    <field name="SOUND_MENU">${soundName}</field>
                </shadow>
            </value>
        </block>
        <block type="sound_isplaying">
            <value name="SOUND_MENU">
                <shadow type="sound_soundsorall_menu">
                    <field name="SOUND_MENU">_all_</field>
                </shadow>
            </value>
        </block>
        ${section('soundTags', true)}
        <block type="sound_settag">
            <field name="ACTION">add</field>
            <value name="SOUND_MENU">
                <shadow type="sound_soundsorall_menu">
                    <field name="SOUND_MENU">${soundName}</field>
                </shadow>
            </value>
            <value name="TAG">
                <shadow type="text">
                    <field name="TEXT">${tagName}</field>
                </shadow>
            </value>
        </block>
        <block type="sound_settagvolume">
            <value name="TAG">
                <shadow type="text">
                    <field name="TEXT">${tagName}</field>
                </shadow>
            </value>
            <value name="VOLUME">
                <shadow type="math_number">
                    <field name="NUM">50</field>
                </shadow>
            </value>
        </block>
        <block type="sound_changetagvolume">
            <value name="TAG">
                <shadow type="text">
                    <field name="TEXT">${tagName}</field>
                </shadow>
            </value>
            <value name="VOLUME">
                <shadow type="math_number">
                    <field name="NUM">-10</field>
                </shadow>
            </value>
        </block>
        <block type="sound_tagvolume">
            <value name="TAG">
                <shadow type="text">
                    <field name="TEXT">${tagName}</field>
                </shadow>
            </value>
        </block>
        <block type="sound_tagcontrol">
            <field name="ACTION">stop</field>
            <value name="TAG">
                <shadow type="text">
                    <field name="TEXT">${tagName}</field>
                </shadow>
            </value>
        </block>
        ` : ''}
        ${categorySeparator}
    </category>
    `;
};

const events = function (isInitialSetup, isStage) {
    return `
    <category
        name="%{BKY_CATEGORY_EVENTS}"
        id="events"
        colour="#FFD500"
        secondaryColour="#CC9900"
    >
        <block type="event_whenflagclicked"/>
        <block type="event_whenkeypressed">
        </block>
        ${isStage ? `
            <block type="event_whenstageclicked"/>
        ` : `
            <block type="event_whenthisspriteclicked"/>
        `}
        <block type="event_whenbackdropswitchesto">
        </block>
        ${blockSeparator}
        <block type="event_whengreaterthan">
            <value name="VALUE">
                <shadow type="math_number">
                    <field name="NUM">10</field>
                </shadow>
            </value>
        </block>
        ${enhanced() ? `
        <block type="event_whentrue"/>
        ` : ''}
        ${blockSeparator}
        <block type="event_whenbroadcastreceived">
        </block>
        <block type="event_broadcast">
            <value name="BROADCAST_INPUT">
                <shadow type="event_broadcast_menu"></shadow>
            </value>
        </block>
        <block type="event_broadcastandwait">
            <value name="BROADCAST_INPUT">
              <shadow type="event_broadcast_menu"></shadow>
            </value>
        </block>
        ${categorySeparator}
    </category>
    `;
};

const control = function (isInitialSetup, isStage, targetId) {
    return `
    <category
        name="%{BKY_CATEGORY_CONTROL}"
        id="control"
        colour="#FFAB19"
        secondaryColour="#CF8B17"
    >
        <block type="control_wait">
            <value name="DURATION">
                <shadow type="math_positive_number">
                    <field name="NUM">1</field>
                </shadow>
            </value>
        </block>
        ${enhanced() ? `
        <block type="control_waitframes">
            <value name="FRAMES">
                <shadow type="math_whole_number">
                    <field name="NUM">30</field>
                </shadow>
            </value>
        </block>
        ` : ''}
        ${blockSeparator}
        <block type="control_repeat">
            <value name="TIMES">
                <shadow type="math_whole_number">
                    <field name="NUM">10</field>
                </shadow>
            </value>
        </block>
        <block id="forever" type="control_forever"/>
        ${blockSeparator}
        <block type="control_if"/>
        <block type="control_if_else"/>
        ${enhanced() ? `
        <block type="control_switch">
            <value name="VALUE">
                <shadow type="text">
                    <field name="TEXT"></field>
                </shadow>
            </value>
            <value name="CASE">
                <shadow type="text">
                    <field name="TEXT">1</field>
                </shadow>
            </value>
        </block>
        ` : ''}
        <block id="wait_until" type="control_wait_until"/>
        <block id="repeat_until" type="control_repeat_until"/>
        ${enhanced() ? `
        <block type="control_warp"/>
        ${section('moreLoops', true)}
        <block type="control_while"/>
        <block type="control_for_each">
            <field name="VARIABLE">i</field>
                <value name="VALUE">
                    <shadow type="math_whole_number">
                        <field name="NUM">10</field>
                    </shadow>
                </value>
        </block>
        <block type="control_break"/>
        <block type="control_continue"/>
        ` : ''}
        ${blockSeparator}
        <block type="control_stop"/>
        ${blockSeparator}
        ${isStage ? `
            <block type="control_create_clone_of">
                <value name="CLONE_OPTION">
                    <shadow type="control_create_clone_of_menu"/>
                </value>
            </block>
        ` : `
            ${section('clones', false)}
            <block type="control_start_as_clone"/>
            <block type="control_create_clone_of">
                <value name="CLONE_OPTION">
                    <shadow type="control_create_clone_of_menu"/>
                </value>
            </block>
            <block type="control_delete_this_clone"/>
            ${enhanced() ? `
            <block type="control_setclonelayer"/>
            <block id="${targetId}_isclone" type="control_isclone"/>
            <block type="control_target_id"/>
            ` : ''}
        `}
        ${categorySeparator}
    </category>
    `;
};

const sensing = function (isInitialSetup, isStage) {
    const name = translate('SENSING_ASK_TEXT', 'What\'s your name?');
    return `
    <category
        name="%{BKY_CATEGORY_SENSING}"
        id="sensing"
        colour="#4CBFE6"
        secondaryColour="#2E8EB8"
    >
        ${isStage ? '' : `
            <block type="sensing_touchingobject">
                <value name="TOUCHINGOBJECTMENU">
                    <shadow type="sensing_touchingobjectmenu"/>
                </value>
            </block>
            <block type="sensing_touchingcolor">
                <value name="COLOR">
                    <shadow type="colour_picker"/>
                </value>
            </block>
            <block type="sensing_coloristouchingcolor">
                <value name="COLOR">
                    <shadow type="colour_picker"/>
                </value>
                <value name="COLOR2">
                    <shadow type="colour_picker"/>
                </value>
            </block>
            <block type="sensing_distanceto">
                <value name="DISTANCETOMENU">
                    <shadow type="sensing_distancetomenu"/>
                </value>
            </block>
            ${blockSeparator}
        `}
        ${isInitialSetup ? '' : `
            <block id="askandwait" type="sensing_askandwait">
                <value name="QUESTION">
                    <shadow type="text">
                        <field name="TEXT">${name}</field>
                    </shadow>
                </value>
            </block>
        `}
        <block id="answer" type="sensing_answer"/>
        ${blockSeparator}
        <block type="sensing_keypressed">
            <value name="KEY_OPTION">
                <shadow type="sensing_keyoptions"/>
            </value>
        </block>
        ${section('mouse', false)}
        <block id="mousedown" type="sensing_mousedown"/>
        ${enhanced() && !isStage ? `
        <block id="mouseclickedme" type="sensing_mouseclickedme"/>
        <block id="istopmost" type="sensing_istopmost"/>
        <block id="onstage" type="sensing_onstage"/>
        ` : ''}
        ${enhanced() ? `
        <block id="mousebutton" type="sensing_mousebutton"/>
        ` : ''}
        <block id="mousex" type="sensing_mousex"/>
        <block id="mousey" type="sensing_mousey"/>
        ${isStage ? '' : `
            ${blockSeparator}
            <block type="sensing_setdragmode" id="sensing_setdragmode"></block>
        `}
        ${blockSeparator}
        <block id="loudness" type="sensing_loudness"/>
        ${blockSeparator}
        <block id="timer" type="sensing_timer"/>
        <block type="sensing_resettimer"/>
        ${blockSeparator}
        ${section('frameRate', false)}
        <block id="deltatime" type="sensing_deltatime"/>
        <block type="sensing_persecond">
            <value name="VALUE">
                <shadow type="math_number">
                    <field name="NUM">100</field>
                </shadow>
            </value>
        </block>
        <block id="framerate" type="sensing_framerate"/>
        ${blockSeparator}
        <block id="of" type="sensing_of">
            <value name="OBJECT">
                <shadow id="sensing_of_object_menu" type="sensing_of_object_menu"/>
            </value>
        </block>
        ${enhanced() ? `
        <block id="stagewidth" type="sensing_stagewidth"/>
        <block id="stageheight" type="sensing_stageheight"/>
        ` : ''}
        ${blockSeparator}
        <block id="current" type="sensing_current"/>
        <block id="dayssince2000" type="sensing_dayssince2000"/>
        ${blockSeparator}
        <block type="sensing_username"/>
        ${categorySeparator}
    </category>
    `;
};

/**
 * 补帧控制。
 *
 * 这一类只在作品设置里开着「动画插值」时才铺出来（或者作品里已经用过这些积木）——
 * 由 blocks/toolbox.ts 决定要不要留，这里只管把它拼出来。
 *
 * 舞台不会动，除了那块查询之外都没意义。
 * @param {boolean} isInitialSetup 还没加载作品
 * @param {boolean} isStage 当前是舞台
 * @return {string} 这一类的 XML
 */
/**
 * 补帧控制。
 *
 * 这一类只在作品设置里开着「动画插值」时才铺出来（或者作品里已经用过这些积木）——
 * 由 blocks/toolbox.ts 决定要不要留，这里只管把它拼出来。
 *
 * 分两段，各带一个小标题：上面是「这一帧不补」的动作积木（作者用得最多的），
 * 下面是这个角色长期的档位设置。舞台不会动，除了那块查询之外都没意义。
 * @param {boolean} isInitialSetup 还没加载作品
 * @param {boolean} isStage 当前是舞台
 * @return {string} 这一类的 XML
 */
const interpolation = function (isInitialSetup, isStage) {
    return `
    <category
        name="%{BKY_CATEGORY_INTERPOLATION}"
        id="interpolation"
        colour="#12B0C9"
        secondaryColour="#0D8A9E"
    >
        ${isStage ? '' : `
            <label text="%{BKY_INTERPOLATION_LABEL_INSTANT}"></label>
            <block type="interpolation_gotoxy">
                <value name="X">
                    <shadow type="math_number">
                        <field name="NUM">0</field>
                    </shadow>
                </value>
                <value name="Y">
                    <shadow type="math_number">
                        <field name="NUM">0</field>
                    </shadow>
                </value>
            </block>
            <block type="interpolation_pointindirection">
                <value name="DIRECTION">
                    <shadow type="math_angle">
                        <field name="NUM">90</field>
                    </shadow>
                </value>
            </block>
            <block type="interpolation_setsize">
                <value name="SIZE">
                    <shadow type="math_number">
                        <field name="NUM">100</field>
                    </shadow>
                </value>
            </block>
            <block type="interpolation_seteffect">
                <value name="VALUE">
                    <shadow type="math_number">
                        <field name="NUM">0</field>
                    </shadow>
                </value>
            </block>
            <block type="interpolation_snap"></block>
            ${categorySeparator}
            <label text="%{BKY_INTERPOLATION_LABEL_SPRITE}"></label>
            <block type="interpolation_setmode"></block>
            <block type="interpolation_settolerance">
                <value name="TOLERANCE">
                    <shadow type="math_number">
                        <field name="NUM">0</field>
                    </shadow>
                </value>
            </block>
            ${blockSeparator}
        `}
        <block id="interpolationenabled" type="interpolation_enabled"></block>
        <block id="projectframerate" type="interpolation_projectframerate"></block>
        ${categorySeparator}
    </category>
    `;
};

const operators = function (isInitialSetup) {
    const apple = translate('OPERATORS_JOIN_APPLE', 'apple');
    const banana = translate('OPERATORS_JOIN_BANANA', 'banana');
    const letter = translate('OPERATORS_LETTEROF_APPLE', 'a');
    return `
    <category
        name="%{BKY_CATEGORY_OPERATORS}"
        id="operators"
        colour="#40BF4A"
        secondaryColour="#389438"
    >
        <block type="operator_add">
            <value name="NUM1">
                <shadow type="math_number">
                    <field name="NUM"/>
                </shadow>
            </value>
            <value name="NUM2">
                <shadow type="math_number">
                    <field name="NUM"/>
                </shadow>
            </value>
        </block>
        <block type="operator_subtract">
            <value name="NUM1">
                <shadow type="math_number">
                    <field name="NUM"/>
                </shadow>
            </value>
            <value name="NUM2">
                <shadow type="math_number">
                    <field name="NUM"/>
                </shadow>
            </value>
        </block>
        <block type="operator_multiply">
            <value name="NUM1">
                <shadow type="math_number">
                    <field name="NUM"/>
                </shadow>
            </value>
            <value name="NUM2">
                <shadow type="math_number">
                    <field name="NUM"/>
                </shadow>
            </value>
        </block>
        <block type="operator_divide">
            <value name="NUM1">
                <shadow type="math_number">
                    <field name="NUM"/>
                </shadow>
            </value>
            <value name="NUM2">
                <shadow type="math_number">
                    <field name="NUM"/>
                </shadow>
            </value>
        </block>
        <block type="operator_arithmetic">
            <field name="OP1">+</field>
            <value name="NUM1">
                <shadow type="math_number">
                    <field name="NUM"/>
                </shadow>
            </value>
            <value name="NUM2">
                <shadow type="math_number">
                    <field name="NUM"/>
                </shadow>
            </value>
        </block>
        ${blockSeparator}
        <block type="operator_random">
            <value name="FROM">
                <shadow type="math_number">
                    <field name="NUM">1</field>
                </shadow>
            </value>
            <value name="TO">
                <shadow type="math_number">
                    <field name="NUM">10</field>
                </shadow>
            </value>
        </block>
        ${blockSeparator}
        <block type="operator_gt">
            <value name="OPERAND1">
                <shadow type="text">
                    <field name="TEXT"/>
                </shadow>
            </value>
            <value name="OPERAND2">
                <shadow type="text">
                    <field name="TEXT">50</field>
                </shadow>
            </value>
        </block>
        <block type="operator_lt">
            <value name="OPERAND1">
                <shadow type="text">
                    <field name="TEXT"/>
                </shadow>
            </value>
            <value name="OPERAND2">
                <shadow type="text">
                    <field name="TEXT">50</field>
                </shadow>
            </value>
        </block>
        <block type="operator_equals">
            <value name="OPERAND1">
                <shadow type="text">
                    <field name="TEXT"/>
                </shadow>
            </value>
            <value name="OPERAND2">
                <shadow type="text">
                    <field name="TEXT">50</field>
                </shadow>
            </value>
        </block>
        <block type="operator_compare">
            <field name="OP1">&gt;</field>
            <value name="OPERAND1">
                <shadow type="text">
                    <field name="TEXT"/>
                </shadow>
            </value>
            <value name="OPERAND2">
                <shadow type="text">
                    <field name="TEXT">50</field>
                </shadow>
            </value>
        </block>
        ${blockSeparator}
        <block type="operator_and"/>
        <block type="operator_or"/>
        <block type="operator_logic">
            <field name="OP1">&amp;</field>
        </block>
        <block type="operator_not"/>
        ${enhanced() ? `
        <block type="operator_ternary">
            <value name="THEN">
                <shadow type="text">
                    <field name="TEXT">${apple}</field>
                </shadow>
            </value>
            <value name="ELSE">
                <shadow type="text">
                    <field name="TEXT">${banana}</field>
                </shadow>
            </value>
        </block>
        ` : ''}
        ${blockSeparator}
        ${isInitialSetup ? '' : `
            ${section('text', false)}
            <block type="operator_join">
                <value name="STRING1">
                    <shadow type="text">
                        <field name="TEXT">${apple} </field>
                    </shadow>
                </value>
                <value name="STRING2">
                    <shadow type="text">
                        <field name="TEXT">${banana}</field>
                    </shadow>
                </value>
            </block>
            <block type="operator_letter_of">
                <value name="LETTER">
                    <shadow type="math_whole_number">
                        <field name="NUM">1</field>
                    </shadow>
                </value>
                <value name="STRING">
                    <shadow type="text">
                        <field name="TEXT">${apple}</field>
                    </shadow>
                </value>
            </block>
            <block type="operator_length">
                <value name="STRING">
                    <shadow type="text">
                        <field name="TEXT">${apple}</field>
                    </shadow>
                </value>
            </block>
            <block type="operator_contains" id="operator_contains">
              <value name="STRING1">
                <shadow type="text">
                  <field name="TEXT">${apple}</field>
                </shadow>
              </value>
              <value name="STRING2">
                <shadow type="text">
                  <field name="TEXT">${letter}</field>
                </shadow>
              </value>
            </block>
        `}
        ${blockSeparator}
        ${section('math', false)}
        <block type="operator_mod">
            <value name="NUM1">
                <shadow type="math_number">
                    <field name="NUM"/>
                </shadow>
            </value>
            <value name="NUM2">
                <shadow type="math_number">
                    <field name="NUM"/>
                </shadow>
            </value>
        </block>
        <block type="operator_round">
            <value name="NUM">
                <shadow type="math_number">
                    <field name="NUM"/>
                </shadow>
            </value>
        </block>
        ${enhanced() ? `
        <block type="operator_roundto">
            <value name="NUM">
                <shadow type="math_number">
                    <field name="NUM">3.14159</field>
                </shadow>
            </value>
                <value name="DIGITS">
                    <shadow type="math_integer">
                        <field name="NUM">2</field>
                    </shadow>
                </value>
        </block>
        ` : ''}
        <block type="operator_mathop">
            <value name="NUM">
                <shadow type="math_number">
                    <field name="NUM"/>
                </shadow>
            </value>
        </block>
        ${enhanced() ? `
        <block type="operator_clamp">
            <value name="NUM">
                <shadow type="math_number">
                    <field name="NUM">999</field>
                </shadow>
            </value>
            <value name="MIN">
                <shadow type="math_number">
                    <field name="NUM">0</field>
                </shadow>
            </value>
            <value name="MAX">
                <shadow type="math_number">
                    <field name="NUM">100</field>
                </shadow>
            </value>
        </block>
        <block type="operator_maprange">
            <value name="NUM">
                <shadow type="math_number">
                    <field name="NUM">15</field>
                </shadow>
            </value>
            <value name="FROM_LOW">
                <shadow type="math_number">
                    <field name="NUM">0</field>
                </shadow>
            </value>
            <value name="FROM_HIGH">
                <shadow type="math_number">
                    <field name="NUM">100</field>
                </shadow>
            </value>
            <value name="TO_LOW">
                <shadow type="math_number">
                    <field name="NUM">0</field>
                </shadow>
            </value>
            <value name="TO_HIGH">
                <shadow type="math_number">
                    <field name="NUM">1</field>
                </shadow>
            </value>
        </block>
        <block type="operator_sign">
            <value name="NUM">
                <shadow type="math_number">
                    <field name="NUM">-5</field>
                </shadow>
            </value>
        </block>
        <block type="operator_log">
            <value name="NUM">
                <shadow type="math_number">
                    <field name="NUM">8</field>
                </shadow>
            </value>
            <value name="BASE">
                <shadow type="math_number">
                    <field name="NUM">2</field>
                </shadow>
            </value>
        </block>
        <block type="operator_nthroot">
            <value name="N">
                <shadow type="math_number">
                    <field name="NUM">3</field>
                </shadow>
            </value>
            <value name="NUM">
                <shadow type="math_number">
                    <field name="NUM">27</field>
                </shadow>
            </value>
        </block>
        <block type="operator_pi"/>
        <block type="operator_e"/>
        ` : ''}
        ${categorySeparator}
    </category>
    `;
};

const variables = function () {
    return `
    <category
        name="%{BKY_CATEGORY_VARIABLES}"
        id="variables"
        colour="#FF8C1A"
        secondaryColour="#DB6E00"
        custom="VARIABLE"
    >
    </category>
    `;
};

const lists = function () {
    return `
    <category
        name="%{BKY_CATEGORY_LISTS}"
        id="lists"
        colour="#FF661A"
        secondaryColour="#FF5500"
        custom="LIST"
    >
    </category>
    `;
};

const myBlocks = function () {
    return `
    <category
        name="%{BKY_CATEGORY_MYBLOCKS}"
        id="myBlocks"
        colour="#FF6680"
        secondaryColour="#FF4D6A"
        custom="PROCEDURE"
    >
    </category>
    `;
};
/* eslint-enable no-unused-vars */

const xmlOpen = '<xml style="display: none">';
const xmlClose = '</xml>';

/**
 * @param {!boolean} isInitialSetup - Whether the toolbox is for initial setup. If the mode is "initial setup",
 * blocks with localized default parameters (e.g. ask and wait) should not be loaded. (LLK/scratch-gui#5445)
 * @param {?boolean} isStage - Whether the toolbox is for a stage-type target. This is always set to true
 * when isInitialSetup is true.
 * @param {?string} targetId - The current editing target
 * @param {?Array.<object>} categoriesXML - optional array of `{id,xml}` for categories. This can include both core
 * and other extensions: core extensions will be placed in the normal Scratch order; others will go at the bottom.
 * @property {string} id - the extension / category ID.
 * @property {string} xml - the `<category>...</category>` XML for this extension / category.
 * @param {?string} costumeName - The name of the default selected costume dropdown.
 * @param {?string} backdropName - The name of the default selected backdrop dropdown.
 * @param {?string} soundName -  The name of the default selected sound dropdown.
 * @returns {string} - a ScratchBlocks-style XML document for the contents of the toolbox.
 */
const makeToolboxXML = function (isInitialSetup, isStage = true, targetId, categoriesXML = [],
    costumeName = '', backdropName = '', soundName = '') {
    isStage = isInitialSetup || isStage;
    const gap = [categorySeparator];

    costumeName = xmlEscape(costumeName);
    backdropName = xmlEscape(backdropName);
    soundName = xmlEscape(soundName);

    categoriesXML = categoriesXML.slice();
    const moveCategory = categoryId => {
        const index = categoriesXML.findIndex(categoryInfo => categoryInfo.id === categoryId);
        if (index >= 0) {
            // remove the category from categoriesXML and return its XML
            const [categoryInfo] = categoriesXML.splice(index, 1);
            return categoryInfo.xml;
        }
        // return `undefined`
    };
    
    const motionXML = moveCategory('motion') || motion(isInitialSetup, isStage, targetId);
    const looksXML = moveCategory('looks') || looks(isInitialSetup, isStage, targetId, costumeName, backdropName);
    const soundXML = moveCategory('sound') || sound(isInitialSetup, isStage, targetId, soundName);
    const eventsXML = moveCategory('event') || events(isInitialSetup, isStage, targetId);
    const controlXML = moveCategory('control') || control(isInitialSetup, isStage, targetId);
    const sensingXML = moveCategory('sensing') || sensing(isInitialSetup, isStage, targetId);
    const interpolationXML = moveCategory('interpolation') ||
        interpolation(isInitialSetup, isStage, targetId);
    const operatorsXML = moveCategory('operators') || operators(isInitialSetup, isStage, targetId);
    const variablesXML = moveCategory('data') || variables(isInitialSetup, isStage, targetId);
    const listsXML = moveCategory('data_lists') || lists(isInitialSetup, isStage, targetId);
    const myBlocksXML = moveCategory('procedures') || myBlocks(isInitialSetup, isStage, targetId);

    const everything = [
        xmlOpen,
        motionXML, gap,
        looksXML, gap,
        soundXML, gap,
        eventsXML, gap,
        controlXML, gap,
        sensingXML, gap,
        operatorsXML, gap,
        variablesXML, gap,
        listsXML, gap,
        myBlocksXML, gap,
        // 补帧控制排在内置类别的最后 —— 它是给需要的人用的，不该夹在常用的那几类中间
        interpolationXML
    ];

    for (const extensionCategory of categoriesXML) {
        everything.push(gap, extensionCategory.xml);
    }

    everything.push(xmlClose);
    return everything.join('\n');
};

export default makeToolboxXML;
