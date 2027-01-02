/**
 * @license
 * Visual Blocks Editor
 *
 * Copyright 2016 Massachusetts Institute of Technology
 * All rights reserved.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

'use strict';

goog.provide('Blockly.Blocks.control');

goog.require('Blockly.Blocks');
goog.require('Blockly.Colours');
goog.require('Blockly.ScratchBlocks.VerticalExtensions');


Blockly.Blocks['control_forever'] = {
  /**
   * Block for repeat n times (external number).
   * https://blockly-demo.appspot.com/static/demos/blockfactory/index.html#5eke39
   * @this Blockly.Block
   */
  init: function() {
    this.jsonInit({
      "id": "control_forever",
      "message0": Blockly.Msg.CONTROL_FOREVER,
      "message1": "%1", // Statement
      "message2": "%1", // Icon
      "lastDummyAlign2": "RIGHT",
      "args1": [
        {
          "type": "input_statement",
          "name": "SUBSTACK"
        }
      ],
      "args2": [
        {
          "type": "field_image",
          "src": Blockly.mainWorkspace.options.pathToMedia + "repeat.svg",
          "width": 24,
          "height": 24,
          "alt": "*",
          "flip_rtl": true
        }
      ],
      "category": Blockly.Categories.control,
      "extensions": ["colours_control", "shape_end"]
    });
  }
};

Blockly.Blocks['control_repeat'] = {
  /**
   * Block for repeat n times (external number).
   * https://blockly-demo.appspot.com/static/demos/blockfactory/index.html#so57n9
   * @this Blockly.Block
   */
  init: function() {
    this.jsonInit({
      "id": "control_repeat",
      "message0": Blockly.Msg.CONTROL_REPEAT,
      "message1": "%1", // Statement
      "message2": "%1", // Icon
      "lastDummyAlign2": "RIGHT",
      "args0": [
        {
          "type": "input_value",
          "name": "TIMES"
        }
      ],
      "args1": [
        {
          "type": "input_statement",
          "name": "SUBSTACK"
        }
      ],
      "args2": [
        {
          "type": "field_image",
          "src": Blockly.mainWorkspace.options.pathToMedia + "repeat.svg",
          "width": 24,
          "height": 24,
          "alt": "*",
          "flip_rtl": true
        }
      ],
      "category": Blockly.Categories.control,
      "extensions": ["colours_control", "shape_statement"]
    });
  }
};

/**
 * 「否则如果」最多能加几条，上限。
 *
 * 和 scratch-vm 的 util/extensible-blocks.js 里那个数必须一致 —— 那边夹到 64，
 * 这边放得更宽的话，多出来的分支存下去、跑起来会被 VM 悄悄忽略。
 */
Blockly.Blocks.CONTROL_IF_MAX_ELIF = 64;

/**
 * 尾巴那个 dummy input 的名字，➕/➖ 挂在它上面。
 *
 * 追在最后一个 statement input 后面：那里本来就是 C 形积木自己那条底边，
 * `computeInputHeight_` 给这一行的高度正好是 EXTRA_STATEMENT_ROW_Y，和底边一样
 * 高，所以积木不会因为多了个按钮而变高。渲染器一行都不用改。
 */
Blockly.Blocks.CONTROL_IF_TAIL = 'IF_TAIL';

/** 「否则」那条横杠的 input 名。原版这个 dummy 是匿名的，这里给它起了名字。 */
Blockly.Blocks.CONTROL_IF_ELSE_LABEL = 'ELSE_LABEL';

/**
 * 第 n 条分支的「那么」横杠的 input 名。
 * @param {number} index 第几条，1 起。
 * @returns {string} input 名。
 */
Blockly.Blocks.controlIfThenName_ = function(index) {
  return 'IF_THEN' + index;
};

/**
 * 第 n 条分支的条件 input 名。和 VM 的 ifConditionName 必须一致。
 * @param {number} index 第几条，1 起。
 * @returns {string} input 名。
 */
Blockly.Blocks.controlIfConditionName_ = function(index) {
  return index <= 1 ? 'CONDITION' : 'CONDITION' + index;
};

/**
 * 第 n 条分支的 substack input 名。和 VM 的 ifBranchName 必须一致。
 *
 * SUBSTACK2 被原版占去当「否则」了，所以第二条分支只能从 SUBSTACK3 起跳。
 *
 * @param {number} index 第几条，1 起。
 * @returns {string} input 名。
 */
Blockly.Blocks.controlIfBranchName_ = function(index) {
  return index <= 1 ? 'SUBSTACK' : 'SUBSTACK' + (index + 1);
};

/**
 * 把「如果 %1 那么」拆成前缀和后缀两段。
 *
 * 拆消息而不是自己写「那么」：这句话是要翻译的，拆出来复用，第二条分支往后就沿
 * 用同一组词，翻译不用改一个字。
 *
 * @returns {!Array.<string>} [前缀, 后缀]。
 */
Blockly.Blocks.controlIfMessageParts_ = function() {
  var parts = String(Blockly.Msg.CONTROL_IF || 'if %1 then').split(/%\d+/);
  return [(parts[0] || '').trim(), (parts[1] || '').trim()];
};

/**
 * 「否则如果」那四个字。
 *
 * 没有现成的翻译词条，用「否则」和「如果」拼。拉丁字母之间要留空格（else if），
 * 中日韩不要（否则如果），判据就看接缝两边的那个字符。
 *
 * @returns {string} 标签文字。
 */
Blockly.Blocks.controlElseIfLabel_ = function() {
  var elseText = String(Blockly.Msg.CONTROL_ELSE || 'else').trim();
  var ifText = Blockly.Blocks.controlIfMessageParts_()[0];
  if (!ifText) {
    return elseText;
  }
  var sep = /[A-Za-z0-9]$/.test(elseText) && /^[A-Za-z0-9]/.test(ifText) ? ' ' : '';
  return elseText + sep + ifText;
};

/**
 * 「如果」和「如果否则」共用的那套东西。
 *
 * 两块积木的区别只有一个：末尾有没有那条「否则」。所以只写一份，用 `this.type`
 * 分岔 —— Blockly 在调 init 之前就把 type 赋好了。
 *
 * 分支数记在 mutation 的 `elif` 上，记的是**多出来的那几条**，原版形态就是 0。
 * 0 的时候 mutationToDom 返回 null，积木一个字节都不多写 —— 没点过 ➕ 的「如果」
 * 存出去和原版完全一样。
 *
 * 形状永远长这样，末尾那条无条件的「否则」在多分支状态下一定在：
 *
 *     如果      <c1>  那么
 *         [ ]
 *     否则如果  <c2>  那么      ← 一次 ➕ 加一条，插在「否则」前面
 *         [ ]
 *     否则                      ← 无条件，始终在最后
 *         [ ]
 *                       ⊖ ⊕
 *
 * 「否则如果」串到头得有个出口，所以「如果」（本来没有「否则」）一长出第一条
 * 「否则如果」，末尾那条「否则」也跟着长出来；➖ 减到一条不剩时再退回纯「如果」。
 * 也就是 `有否则 ⟺ 本来就是如果否则 || 条件分支数 > 1`，VM 那边同一条判据写在
 * util/extensible-blocks 的 ifHasElse 里。
 */
Blockly.Blocks.CONTROL_IF_MIXIN = {
  /**
   * @this Blockly.Block
   */
  init: function() {
    this.jsonInit({
      "type": this.type,
      "message0": Blockly.Msg.CONTROL_IF,
      "message1": "%1", // Statement
      "args0": [
        {
          "type": "input_value",
          "name": "CONDITION",
          "check": "Boolean"
        }
      ],
      "args1": [
        {
          "type": "input_statement",
          "name": "SUBSTACK"
        }
      ],
      "category": Blockly.Categories.control,
      "extensions": ["colours_control", "shape_statement"]
    });
    this.elifCount_ = 0;
    // 「否则」那两行不走 jsonInit 的 message2/message3，自己搭，见 appendElseRow_。
    if (this.type === 'control_if_else') {
      this.appendElseRow_();
    }
    this.appendIfTail_();
  },
  /**
   * 末尾那条无条件的「否则」，一条横杠加一个 substack。
   *
   * 长出来的东西和原版一模一样，唯一的区别是那条横杠的 dummy input 有名字：
   * 加「否则如果」时要把新的几行插到它**前面**，而 moveInputBefore 只认名字，
   * 原版那个匿名 dummy 没法当锚点。
   *
   * @private
   * @this Blockly.Block
   */
  appendElseRow_: function() {
    this.appendDummyInput(Blockly.Blocks.CONTROL_IF_ELSE_LABEL)
        .appendField(Blockly.Msg.CONTROL_ELSE);
    this.appendStatementInput('SUBSTACK2');
  },
  /**
   * 有几条「否则如果」，记在 mutation 上。
   *
   * 一条都没有就返回 null —— 原版形态的积木不写 mutation。调用方都做了 null 的
   * 判断（xml.js、block_events.js、insertion_marker_manager.js）。
   *
   * @returns {Element} mutation 元素，或者 null。
   * @this Blockly.Block
   */
  mutationToDom: function() {
    // 「否则」有没有和「否则如果」有几条是两件事：if → if else → if elif else 逐级增减，
    // 所以 else 要单独记；只有和这个 opcode 的默认形态一样时才省掉 mutation。
    var hasElse = !!this.getInput('SUBSTACK2');
    if (!this.elifCount_ && hasElse === (this.type === 'control_if_else')) {
      return null;
    }
    var container = document.createElement('mutation');
    container.setAttribute('elif', this.elifCount_);
    container.setAttribute('else', String(hasElse));
    /*
     * 存档降级会把根积木的 opcode 改成 control_if_else（它得有个「否则」来装下
     * 面那一节），所以「本来是哪一种」得自己记着，不然读回来的「如果」全变成
     * 「如果否则」。只有「如果」才写，不写就是「如果否则」。
     */
    if (this.type === 'control_if') {
      container.setAttribute('base', 'control_if');
    }
    return container;
  },
  /**
   * 从 mutation 恢复分支数。
   *
   * 这里只建 input，不建里面的东西：XML 加载时 `<value name="CONDITION2">` 里本
   * 来就带着自己的内容，Blockly 会在处理完 mutation 之后接上去。
   *
   * @param {!Element} xmlElement mutation 元素。
   * @this Blockly.Block
   */
  domToMutation: function(xmlElement) {
    var elif = parseInt(xmlElement.getAttribute('elif'), 10) || 0;
    // 老存档没有 else 属性：有「否则如果」或本来就是 if_else 就带「否则」。
    var hasElse = xmlElement.hasAttribute('else') ?
        xmlElement.getAttribute('else') === 'true' :
        elif > 0 || this.type === 'control_if_else';
    this.updateIfShape_(elif + 1, hasElse);
  },
  /**
   * mutation 的 XML 文本，永远是一个真元素。
   *
   * 发 BlockChange 事件时不能用 mutationToDom 的 null —— VM 那边
   * `mutationAdapter(null)` 会直接抛。
   *
   * @returns {string} XML 文本。
   * @this Blockly.Block
   */
  ifMutationText_: function() {
    var dom = this.mutationToDom();
    return dom ? Blockly.Xml.domToText(dom) : '<mutation elif="0"></mutation>';
  },
  /**
   * 把条件分支数改成 count（不含末尾那条「否则」）。
   *
   * @param {number} count 想要几条，会被夹进 [1, 上限+1]。
   * @param {boolean=} wantElse 要不要末尾的「否则」；不传就按分支数和 opcode 推。
   * @private
   * @this Blockly.Block
   */
  updateIfShape_: function(count, wantElse) {
    count = Math.max(1,
        Math.min(Blockly.Blocks.CONTROL_IF_MAX_ELIF + 1, count));
    wantElse = wantElse === undefined ?
        count > 1 || this.type === 'control_if_else' : wantElse;
    var current = this.elifCount_ + 1;
    if (count === current && wantElse === !!this.getInput('SUBSTACK2')) {
      return;
    }
    var wasRendered = this.rendered;
    // 尾巴先摘掉，加完分支再挂回去，➕ 才一直在最下面那条边上。
    if (this.getInput(Blockly.Blocks.CONTROL_IF_TAIL)) {
      this.removeInput(Blockly.Blocks.CONTROL_IF_TAIL);
    }
    /*
     * 「否则」要先于「否则如果」建出来：新分支得插在它前面，没有它就没有锚点。
     * 反过来拆的时候则要等分支都拆完再拆它。
     */
    if (wantElse &&!this.getInput(Blockly.Blocks.CONTROL_IF_ELSE_LABEL)) {
      this.appendElseRow_();
    }
    var elseLabel = this.getInput(Blockly.Blocks.CONTROL_IF_ELSE_LABEL) ?
        Blockly.Blocks.CONTROL_IF_ELSE_LABEL : null;
    var thenText = Blockly.Blocks.controlIfMessageParts_()[1];
    for (var i = current + 1; i <= count; i++) {
      var names = [Blockly.Blocks.controlIfConditionName_(i)];
      this.appendValueInput(names[0]).setCheck('Boolean')
          .appendField(Blockly.Blocks.controlElseIfLabel_());
      /*
       * 「那么」那格 dummy 末尾挂一个 ➖，只删这一条（#598）。没有「那么」字样的语言也建这格
       * dummy，专门放 ➖：value input 上的字段画在插槽前面，挂不到条件后面去。
       */
      names.push(Blockly.Blocks.controlIfThenName_(i));
      var thenRow = this.appendDummyInput(names[1]);
      if (thenText) {
        thenRow.appendField(thenText);
      }
      thenRow.appendField(new Blockly.FieldPlus(function() {
        var block = this.sourceBlock_;
        block.removeIfBranchAt_(block.ifRowOfField_(this));
      }, Blockly.Msg.CONTROL_ELSEIF_REMOVE_THIS || '删除这一条否则如果', true));
      names.push(Blockly.Blocks.controlIfBranchName_(i));
      this.appendStatementInput(names[names.length - 1]);
      // 新分支要排在「否则」前面，否则「否则」就不在末尾了。
      if (elseLabel) {
        for (var k = 0; k < names.length; k++) {
          this.moveInputBefore(names[k], elseLabel);
        }
      }
    }
    for (var j = current; j > count; j--) {
      this.removeIfBranchRow_(j);
    }
    if (!wantElse && elseLabel) {
      this.removeIfInputs_(['SUBSTACK2', Blockly.Blocks.CONTROL_IF_ELSE_LABEL]);
    }
    this.elifCount_ = count - 1;
    this.appendIfTail_();
    if (wasRendered && !this.isInsertionMarker()) {
      this.initSvg();
      this.render();
    }
  },
  /**
   * 拆掉第 index 条分支的三个 input。
   *
   * 用户搭在分支里的积木不能跟着一起没：断开，留在工作区上。
   *
   * @param {number} index 第几条，1 起。
   * @private
   * @this Blockly.Block
   */
  removeIfBranchRow_: function(index) {
    this.removeIfInputs_([
      Blockly.Blocks.controlIfBranchName_(index),
      Blockly.Blocks.controlIfThenName_(index),
      Blockly.Blocks.controlIfConditionName_(index)
    ]);
  },
  /**
   * 拆掉几个 input，用户搭在里面的积木断开留在工作区上。
   *
   * @param {!Array.<string>} names 要拆的 input 名。
   * @private
   * @this Blockly.Block
   */
  removeIfInputs_: function(names) {
    for (var i = 0; i < names.length; i++) {
      var doomed = this.getInput(names[i]);
      if (!doomed) {
        continue;
      }
      if (doomed.connection) {
        /*
         * 顺序要紧：先摘掉 shadowDom，再断连接。
         *
         * 反过来的话，disconnect 会走 respawnShadow_ 当场把占位块重新生出来 ——
         * 它的 create/move 事件排在我们的 mutation 事件**后面**到达 VM，于是 VM
         * 刚按新的分支数清掉的 input 又被装了回去，留下一个 `block: null` 的孤
         * 儿条目跟着存进 project.json。
         */
        doomed.connection.setShadowDom(null);
        var child = doomed.connection.targetBlock();
        if (child && !child.isShadow()) {
          child.unplug();
          if (child.bumpNeighbours_) {
            child.bumpNeighbours_();
          }
        }
      }
      this.removeInput(names[i], true);
    }
  },
  /**
   * 挂上尾巴：底边上那个右对齐的 ➕（以及 ➖）。
   *
   * 积木栏里照样画 —— 看得见才知道这块积木能扩展。点了不会有反应，拦在
   * `Blockly.FieldPlus.showEditor_` 里。
   *
   * @private
   * @this Blockly.Block
   */
  appendIfTail_: function() {
    var tail = this.appendDummyInput(Blockly.Blocks.CONTROL_IF_TAIL);
    tail.setAlign(Blockly.ALIGN_RIGHT);
    // ➖ 有「否则如果」或有「否则」时出现：先减「否则如果」，再减「否则」，减光了就是单独的 if。
    if (this.elifCount_ > 0 || this.getInput('SUBSTACK2')) {
      tail.appendField(new Blockly.FieldPlus(function() {
        this.sourceBlock_.removeIfBranch_();
      }, Blockly.Msg.CONTROL_ELSEIF_REMOVE || '少一条否则如果', true));
    }
    tail.appendField(new Blockly.FieldPlus(function() {
      this.sourceBlock_.addIfBranch_();
    }, Blockly.Msg.CONTROL_ELSEIF_ADD || '再加一条否则如果'));
  },
  /**
   * ➕ 点下去：多一条「否则如果」。
   *
   * 改形状和发 mutation 事件包在同一个事件组里，撤销才是一步退回去。
   *
   * @private
   * @this Blockly.Block
   */
  addIfBranch_: function() {
    if (this.elifCount_ >= Blockly.Blocks.CONTROL_IF_MAX_ELIF) {
      return;
    }
    // 没有「否则」时先长出「否则」；已经有了才长「否则如果」。
    this.changeIfShape_(this.elifCount_ + (this.getInput('SUBSTACK2') ? 2 : 1), true);
  },
  /**
   * ➖ 点下去：少一条「否则如果」。
   *
   * @private
   * @this Blockly.Block
   */
  removeIfBranch_: function() {
    if (this.elifCount_ > 0) {
      this.changeIfShape_(this.elifCount_, true);
    } else if (this.getInput('SUBSTACK2')) {
      this.changeIfShape_(1, false);
    }
  },
  /**
   * 某个 ➖ 在第几条「否则如果」上。按当下的 input 找，不在建的时候记：中间删掉一条之后，
   * 下面那几条的位置都往上挪了一格。
   *
   * @param {!Blockly.Field} field 被点的那个 ➖。
   * @returns {number} 第几条（2 起，1 是最上面的「如果」）；找不到是 0。
   * @private
   * @this Blockly.Block
   */
  ifRowOfField_: function(field) {
    for (var i = 2; i <= this.elifCount_ + 1; i++) {
      var row = this.getInput(Blockly.Blocks.controlIfThenName_(i));
      if (row && row.fieldRow.indexOf(field) >= 0) {
        return i;
      }
    }
    return 0;
  },
  /**
   * 行尾 ➖：只删第 index 条「否则如果」（#598）。
   *
   * 这一条里的积木断开、留在工作区上；下面几条的条件和积木各往上挪一格；最后把已经空了的
   * 末一条拆掉。挪动和改形状在同一个事件组里，撤销一步退回。不能直接套 changeIfShape_：
   * 它自己开事件组，setGroup(true) 会换一个新组号，挪动那几步就和改形状分成两步撤销了。
   *
   * @param {number} index 第几条，2 起。
   * @private
   * @this Blockly.Block
   */
  removeIfBranchAt_: function(index) {
    var count = this.elifCount_ + 1;
    if (index < 2 || index > count) {
      return;
    }
    var block = this;
    var childAt = function(name) {
      var input = block.getInput(name);
      return input && input.connection ? input.connection.targetBlock() : null;
    };
    var ownGroup = !Blockly.Events.getGroup();
    if (ownGroup) {
      Blockly.Events.setGroup(true);
    }
    try {
      var oldMutation = this.ifMutationText_();
      // 这一条里的条件和积木：断开留在工作区上
      [Blockly.Blocks.controlIfConditionName_(index),
        Blockly.Blocks.controlIfBranchName_(index)].forEach(function(name) {
        var child = childAt(name);
        if (child && !child.isShadow()) {
          child.unplug();
          if (child.bumpNeighbours_) {
            child.bumpNeighbours_();
          }
        }
      });
      // 下面几条各往上挪一格（语句口里是一整串，unplug 不愈合，整串跟着走）
      for (var j = index + 1; j <= count; j++) {
        var pairs = [
          [Blockly.Blocks.controlIfConditionName_(j), Blockly.Blocks.controlIfConditionName_(j - 1)],
          [Blockly.Blocks.controlIfBranchName_(j), Blockly.Blocks.controlIfBranchName_(j - 1)]
        ];
        for (var p = 0; p < pairs.length; p++) {
          var moving = childAt(pairs[p][0]);
          if (!moving || moving.isShadow()) {
            continue;
          }
          moving.unplug();
          var into = this.getInput(pairs[p][1]).connection;
          into.connect(moving.outputConnection || moving.previousConnection);
        }
      }
      this.updateIfShape_(count - 1, true);
      Blockly.Events.fire(new Blockly.Events.BlockChange(
          this, 'mutation', null, oldMutation, this.ifMutationText_()));
    } finally {
      if (ownGroup) {
        Blockly.Events.setGroup(false);
      }
    }
  },
  /**
   * 改形状并把变更告诉 VM。
   *
   * 走 control_stop 那条自己发 BlockChange('mutation') 的路，不用 Mutator 齿轮气
   * 泡 —— 那个图标画在积木左上角、要另外定义一套只在气泡里用的辅助积木，而且在
   * 3.0 的多 workspace 架构下没验证过。
   *
   * @param {number} count 新的条件分支数。
   * @param {boolean} wantElse 新形状有没有末尾的「否则」。
   * @private
   * @this Blockly.Block
   */
  changeIfShape_: function(count, wantElse) {
    Blockly.Events.setGroup(true);
    try {
      var oldMutation = this.ifMutationText_();
      this.updateIfShape_(count, wantElse);
      var newMutation = this.ifMutationText_();
      Blockly.Events.fire(new Blockly.Events.BlockChange(
          this, 'mutation', null, oldMutation, newMutation));
      // 变高变宽之后可能压到旁边没连上的积木，推开它们。
      if (this.rendered && this.bumpNeighbours_) {
        this.bumpNeighbours_();
      }
    } finally {
      Blockly.Events.setGroup(false);
    }
  },
  /**
   * 右键：「如果 那么」和「如果 那么 否则」互相切换。
   *
   * 和点底边 ➕ / ➖ 是同一件事，走同一个 changeIfShape_（一个事件组，撤销一步退回）。
   * 变回「如果 那么」会拆掉「否则」那一格，里面的积木按 removeIfInputs_ 的规矩断开、
   * 留在工作区上，不会丢，撤销能接回去。有「否则如果」的积木不给变回去：那要同时丢掉
   * 好几条分支，不是「切换」该有的分量。
   *
   * @param {!Array} options 菜单项。
   * @this Blockly.Block
   */
  customContextMenu: function(options) {
    if (this.isInFlyout || this.isShadow() || this.isCollapsed() ||
        !this.isEditable() || this.locked ||
        (this.workspace && this.workspace.options && this.workspace.options.readOnly)) {
      return;
    }
    var block = this;
    var hasElse = !!this.getInput('SUBSTACK2');
    var parts = Blockly.Blocks.controlIfMessageParts_();
    var elseText = String(Blockly.Msg.CONTROL_ELSE || 'else').trim();
    var ifThen = [parts[0], parts[1]].filter(Boolean);
    if (!hasElse) {
      options.push({
        enabled: true,
        // 菜单文字就是积木上的字：「如果 那么 否则」
        text: ifThen.concat([elseText]).join(' '),
        group: 'variant',
        callback: function() {
          block.changeIfShape_(block.elifCount_ + 1, true);
        }
      });
    } else if (!this.elifCount_) {
      options.push({
        enabled: true,
        text: ifThen.join(' '),
        group: 'variant',
        callback: function() {
          block.changeIfShape_(1, false);
        }
      });
    }
  }
};

/**
 * Block for if-then.
 *
 * 分支数可变：底边那个 ➕ 点一下多一条「否则如果」。
 */
Blockly.Blocks['control_if'] = Object.assign({}, Blockly.Blocks.CONTROL_IF_MIXIN);

/**
 * Block for if-else.
 *
 * 同上，末尾那条「否则」始终保留。
 */
Blockly.Blocks['control_if_else'] = Object.assign({}, Blockly.Blocks.CONTROL_IF_MIXIN);

// 匹配（#601）。包在函数里：挂在 Blockly.Blocks 上的常量会被代码模式的 schema 当成积木导出。
(function() {
  /**
   * 「匹配」最多几条「当等于」。和 VM util/extensible-blocks 的 MAX_ITEMS 一致。
   */
  var SWITCH_MAX_CASES = 64;

  /** 「其他情况」那条横杠的 input 名。新的「当等于」插在它前面。 */
  var SWITCH_DEFAULT_LABEL = 'DEFAULT_LABEL';

  /** ➕➖ 那一格的 input 名。 */
  var SWITCH_TAIL = 'SWITCH_TAIL';

  /**
   * 第 i 条「当等于」的值 input 名。和 VM 的 switchCaseName 一致。
   * @param {number} index 第几条，1 起。
   * @returns {string} input 名。
   */
  var switchCaseName = function(index) {
    return index <= 1 ? 'CASE' : 'CASE' + index;
  };

  /**
   * 第 i 条「当等于」后半句（「时」和行尾 ➖）那格 dummy 的名字。
   * @param {number} index 第几条，1 起。
   * @returns {string} input 名。
   */
  var switchThenName = function(index) {
    return 'CASE_THEN' + index;
  };

  /**
   * 「当等于 %1 时」拆成前后两段，每条都用同一组词。
   * @returns {!Array.<string>} [前缀, 后缀]。
   */
  var switchCaseParts = function() {
    var parts = String(Blockly.Msg.CONTROL_SWITCH_CASE || 'case %1').split(/%\d+/);
    return [(parts[0] || '').trim(), (parts[1] || '').trim()];
  };

  /**
   * 匹配（原版增强，反馈 #601）：
   *
   *     匹配 (x) 当等于 (1) 时
   *         [ ]
   *     当等于 (2) 时 ⊖            ← ➕ 一次加一条，插在「其他情况」前面
   *         [ ]
   *     其他情况                  ← 始终在最后，空着就是没有
   *         [ ]
   *                       ⊖ ⊕
   *
   * 一块积木装下所有分支，而不是「外壳 + 一块块分支积木」：那种拼法要处理分支积木
   * 被拖到外壳外面、外壳里夹着别的积木、分支积木套在「如果」里这些不合法的摆法，解释器
   * 也没法在外壳里替分支求值；这里每一种摆法都是合法的。增删分支走「否则如果」那一套
   * （➕、底边 ➖、行尾 ➖，一步撤销），条数记在 mutation 的 `items` 上，`prefix` 让 VM
   * 认出 ➖ 收掉的格子，见 VM util/extensible-blocks 的 switch 那一节。
   *
   * 积木库的渲染器在两个 statement 之间才换行，所以第一条「当等于」和「匹配」在同一行。
   */
  Blockly.Blocks['control_switch'] = {
    /**
     * @this Blockly.Block
     */
    init: function() {
      this.jsonInit({
        "type": "control_switch",
        "message0": Blockly.Msg.CONTROL_SWITCH || 'switch %1',
        "args0": [
          {
            "type": "input_value",
            "name": "VALUE"
          }
        ],
        "category": Blockly.Categories.control,
        "extensions": ["colours_control", "shape_statement"]
      });
      this.caseCount_ = 0;
      this.appendDummyInput(SWITCH_DEFAULT_LABEL)
          .appendField(Blockly.Msg.CONTROL_SWITCH_DEFAULT || 'default');
      this.appendStatementInput('SUBSTACK2');
      this.updateSwitchShape_(1);
    },
    /**
     * 只有一条时不写 mutation。
     * @returns {Element} mutation 元素，或者 null。
     * @this Blockly.Block
     */
    mutationToDom: function() {
      if (this.caseCount_ <= 1) {
        return null;
      }
      var container = document.createElement('mutation');
      container.setAttribute('items', String(this.caseCount_));
      container.setAttribute('prefix', 'CASE,SUBSTACK+1');
      return container;
    },
    /**
     * 只建 input 不垫 shadow：XML 里 `<value name="CASE2">` 自带内容。
     * @param {!Element} xmlElement mutation 元素。
     * @this Blockly.Block
     */
    domToMutation: function(xmlElement) {
      var items = parseInt(xmlElement.getAttribute('items'), 10);
      this.updateSwitchShape_(isNaN(items) ? 1 : items);
    },
    /**
     * 发 BlockChange 用的 mutation 文本，永远是一个真元素（VM 对 null 会抛）。
     * @returns {string} XML 文本。
     * @this Blockly.Block
     */
    switchMutationText_: function() {
      var dom = this.mutationToDom();
      return dom ? Blockly.Xml.domToText(dom) :
          '<mutation items="1" prefix="CASE,SUBSTACK+1"></mutation>';
    },
    /**
     * 把条数改成 count。只改形状，不发事件、不垫 shadow。
     * @param {number} count 想要几条，夹进 [1, 上限]。
     * @private
     * @this Blockly.Block
     */
    updateSwitchShape_: function(count) {
      count = Math.max(1, Math.min(SWITCH_MAX_CASES, count));
      if (count === this.caseCount_) {
        return;
      }
      var wasRendered = this.rendered;
      if (this.getInput(SWITCH_TAIL)) {
        this.removeInput(SWITCH_TAIL);
      }
      var label = SWITCH_DEFAULT_LABEL;
      var parts = switchCaseParts();
      for (var i = this.caseCount_ + 1; i <= count; i++) {
        var names = [switchCaseName(i)];
        var caseInput = this.appendValueInput(names[0]);
        if (parts[0]) {
          caseInput.appendField(parts[0]);
        }
        // 后半句和行尾 ➖ 挂在一格 dummy 上：value input 上的字段画在插槽前面
        if (parts[1] || i > 1) {
          names.push(switchThenName(i));
          var thenRow = this.appendDummyInput(names[1]);
          if (parts[1]) {
            thenRow.appendField(parts[1]);
          }
          if (i > 1) {
            thenRow.appendField(new Blockly.FieldPlus(function() {
              var block = this.sourceBlock_;
              block.removeSwitchCaseAt_(block.switchRowOfField_(this));
            }, Blockly.Msg.CONTROL_SWITCH_REMOVE_THIS || 'remove this case', true));
          }
        }
        names.push(Blockly.Blocks.controlIfBranchName_(i));
        this.appendStatementInput(names[names.length - 1]);
        for (var k = 0; k < names.length; k++) {
          this.moveInputBefore(names[k], label);
        }
      }
      for (var j = this.caseCount_; j > count; j--) {
        this.removeSwitchInputs_([
          Blockly.Blocks.controlIfBranchName_(j),
          switchThenName(j),
          switchCaseName(j)
        ]);
      }
      this.caseCount_ = count;
      this.appendSwitchTail_();
      if (wasRendered && !this.isInsertionMarker()) {
        this.initSvg();
        this.render();
      }
    },
    /**
     * 拆掉几个 input，用户搭在里面的积木断开留在工作区上。先摘 shadowDom 再断，原因见
     * CONTROL_IF_MIXIN.removeIfInputs_。
     * @param {!Array.<string>} names input 名。
     * @private
     * @this Blockly.Block
     */
    removeSwitchInputs_: Blockly.Blocks.CONTROL_IF_MIXIN.removeIfInputs_,
    /**
     * 底边的 ⊖ ⊕。积木栏里照样画，点了没反应（FieldPlus.showEditor_ 拦着）。
     * @private
     * @this Blockly.Block
     */
    appendSwitchTail_: function() {
      var tail = this.appendDummyInput(SWITCH_TAIL);
      tail.setAlign(Blockly.ALIGN_RIGHT);
      if (this.caseCount_ > 1) {
        tail.appendField(new Blockly.FieldPlus(function() {
          this.sourceBlock_.changeSwitchShape_(this.sourceBlock_.caseCount_ - 1);
        }, Blockly.Msg.CONTROL_SWITCH_REMOVE || 'remove last case', true));
      }
      tail.appendField(new Blockly.FieldPlus(function() {
        this.sourceBlock_.changeSwitchShape_(this.sourceBlock_.caseCount_ + 1);
      }, Blockly.Msg.CONTROL_SWITCH_ADD || 'add case'));
    },
    /**
     * 给一格「当等于」垫一个文字占位。建的过程不发事件，连接那一步发（照 ternaryBlock.ts）。
     * @param {!Blockly.Input} input 那一格。
     * @param {string} text 占位里的字。
     * @private
     * @this Blockly.Block
     */
    attachCaseShadow_: function(input, text) {
      var shadow;
      Blockly.Events.disable();
      try {
        shadow = this.workspace.newBlock('text');
        shadow.setFieldValue(text, 'TEXT');
        shadow.setShadow(true);
        if (this.rendered) {
          shadow.initSvg();
          shadow.render(false);
        }
      } finally {
        Blockly.Events.enable();
      }
      Blockly.Events.fire(new Blockly.Events.Create(shadow));
      shadow.outputConnection.connect(input.connection);
      input.connection.setShadowDom(Blockly.Xml.blockToDom(shadow));
    },
    /**
     * 改条数并告诉 VM：先改形状、发 mutation，再垫占位 —— VM 收到占位的 move 事件时按
     * 当前的 mutation 判断这一格在不在。整组一个事件组，撤销一步退回。
     * @param {number} count 新的条数。
     * @private
     * @this Blockly.Block
     */
    changeSwitchShape_: function(count) {
      count = Math.max(1, Math.min(SWITCH_MAX_CASES, count));
      if (count === this.caseCount_) {
        return;
      }
      Blockly.Events.setGroup(true);
      try {
        var from = this.caseCount_;
        var oldMutation = this.switchMutationText_();
        this.updateSwitchShape_(count);
        Blockly.Events.fire(new Blockly.Events.BlockChange(
            this, 'mutation', null, oldMutation, this.switchMutationText_()));
        for (var i = from + 1; i <= count; i++) {
          var input = this.getInput(switchCaseName(i));
          if (input) {
            this.attachCaseShadow_(input, '');
          }
        }
        if (this.rendered && !this.isInsertionMarker()) {
          this.render();
        }
        if (this.rendered && this.bumpNeighbours_) {
          this.bumpNeighbours_();
        }
      } finally {
        Blockly.Events.setGroup(false);
      }
    },
    /**
     * 某个行尾 ➖ 在第几条上。按当下的 input 找：中间删掉一条后下面的都往上挪了。
     * @param {!Blockly.Field} field 被点的 ➖。
     * @returns {number} 第几条（2 起），找不到是 0。
     * @private
     * @this Blockly.Block
     */
    switchRowOfField_: function(field) {
      for (var i = 2; i <= this.caseCount_; i++) {
        var row = this.getInput(switchThenName(i));
        if (row && row.fieldRow.indexOf(field) >= 0) {
          return i;
        }
      }
      return 0;
    },
    /**
     * 行尾 ➖：只删第 index 条。这一条的值和积木断开留在工作区上，下面几条各往上挪一格
     * （占位里的字照抄过去），最后拆掉已经空了的末一条。同一个事件组。
     * @param {number} index 第几条，2 起。
     * @private
     * @this Blockly.Block
     */
    removeSwitchCaseAt_: function(index) {
      var count = this.caseCount_;
      if (index < 2 || index > count) {
        return;
      }
      var block = this;
      var connectionOf = function(name) {
        var input = block.getInput(name);
        return input && input.connection;
      };
      var realChild = function(name) {
        var connection = connectionOf(name);
        var child = connection && connection.targetBlock();
        return child && !child.isShadow() ? child : null;
      };
      var shadowField = function(name) {
        var connection = connectionOf(name);
        var child = connection && connection.targetBlock();
        // 盖着真积木时占位不是 targetBlock，从 shadowDom 认不出来，只处理露在外面的
        if (!child || !child.isShadow()) {
          return null;
        }
        return child.getField('TEXT') || child.getField('NUM');
      };
      var ownGroup = !Blockly.Events.getGroup();
      if (ownGroup) {
        Blockly.Events.setGroup(true);
      }
      try {
        var oldMutation = this.switchMutationText_();
        [switchCaseName(index),
          Blockly.Blocks.controlIfBranchName_(index)].forEach(function(name) {
          var child = realChild(name);
          if (child) {
            child.unplug();
            if (child.bumpNeighbours_) {
              child.bumpNeighbours_();
            }
          }
        });
        for (var j = index + 1; j <= count; j++) {
          // 值：真积木整块挪上去；露在外面的占位只抄字
          var fromCase = switchCaseName(j);
          var toCase = switchCaseName(j - 1);
          var moving = realChild(fromCase);
          if (moving) {
            moving.unplug();
            connectionOf(toCase).connect(moving.outputConnection);
          } else {
            var source = shadowField(fromCase);
            var target = shadowField(toCase);
            if (source && target) {
              target.setValue(source.getValue());
            }
          }
          var stack = realChild(Blockly.Blocks.controlIfBranchName_(j));
          if (stack) {
            stack.unplug();
            connectionOf(Blockly.Blocks.controlIfBranchName_(j - 1)).connect(stack.previousConnection);
          }
        }
        this.updateSwitchShape_(count - 1);
        Blockly.Events.fire(new Blockly.Events.BlockChange(
            this, 'mutation', null, oldMutation, this.switchMutationText_()));
      } finally {
        if (ownGroup) {
          Blockly.Events.setGroup(false);
        }
      }
    }
  };
})();

Blockly.Blocks['control_stop'] = {
  /**
   * Block for stop all scripts.
   * @this Blockly.Block
   */
  init: function() {
    var ALL_SCRIPTS = 'all';
    var THIS_SCRIPT = 'this script';
    var OTHER_SCRIPTS = 'other scripts in sprite';
    var stopDropdown = new Blockly.FieldDropdown(function() {
      if (this.sourceBlock_ &&
          this.sourceBlock_.nextConnection &&
          this.sourceBlock_.nextConnection.isConnected()) {
        return [
          [Blockly.Msg.CONTROL_STOP_OTHER, OTHER_SCRIPTS]
        ];
      }
      return [[Blockly.Msg.CONTROL_STOP_ALL, ALL_SCRIPTS],
        [Blockly.Msg.CONTROL_STOP_THIS, THIS_SCRIPT],
        [Blockly.Msg.CONTROL_STOP_OTHER, OTHER_SCRIPTS]
      ];
    }, function(option) {
      // Create an event group to keep field value and mutator in sync
      // Return null at the end because setValue is called here already.
      Blockly.Events.setGroup(true);
      var oldMutation = Blockly.Xml.domToText(this.sourceBlock_.mutationToDom());
      this.sourceBlock_.setNextStatement(option == OTHER_SCRIPTS);
      var newMutation = Blockly.Xml.domToText(this.sourceBlock_.mutationToDom());
      Blockly.Events.fire(new Blockly.Events.BlockChange(this.sourceBlock_,
          'mutation', null, oldMutation, newMutation));
      this.setValue(option);
      Blockly.Events.setGroup(false);
      return null;
    });
    this.appendDummyInput()
        .appendField(Blockly.Msg.CONTROL_STOP)
        .appendField(stopDropdown, 'STOP_OPTION');
    this.setCategory(Blockly.Categories.control);
    this.setColour(Blockly.Colours.control.primary,
        Blockly.Colours.control.secondary,
        Blockly.Colours.control.tertiary
    );
    this.setPreviousStatement(true);
  },
  mutationToDom: function() {
    var container = document.createElement('mutation');
    container.setAttribute('hasnext', this.nextConnection != null);
    return container;
  },
  domToMutation: function(xmlElement) {
    var hasNext = (xmlElement.getAttribute('hasnext') == 'true');
    this.setNextStatement(hasNext);
  }
};

Blockly.Blocks['control_wait'] = {
  /**
   * Block to wait (pause) stack.
   * @this Blockly.Block
   */
  init: function() {
    this.jsonInit({
      "id": "control_wait",
      "message0": Blockly.Msg.CONTROL_WAIT,
      "args0": [
        {
          "type": "input_value",
          "name": "DURATION"
        }
      ],
      "category": Blockly.Categories.control,
      "extensions": ["colours_control", "shape_statement"]
    });
  }
};

Blockly.Blocks['control_wait_until'] = {
  /**
   * Block to wait until a condition becomes true.
   * @this Blockly.Block
   */
  init: function() {
    this.jsonInit({
      "message0": Blockly.Msg.CONTROL_WAITUNTIL,
      "args0": [
        {
          "type": "input_value",
          "name": "CONDITION",
          "check": "Boolean"
        }
      ],
      "category": Blockly.Categories.control,
      "extensions": ["colours_control", "shape_statement"]
    });
  }
};

Blockly.Blocks['control_repeat_until'] = {
  /**
   * Block to repeat until a condition becomes true.
   * @this Blockly.Block
   */
  init: function() {
    this.jsonInit({
      "message0": Blockly.Msg.CONTROL_REPEATUNTIL,
      "message1": "%1",
      "message2": "%1",
      "lastDummyAlign2": "RIGHT",
      "args0": [
        {
          "type": "input_value",
          "name": "CONDITION",
          "check": "Boolean"
        }
      ],
      "args1": [
        {
          "type": "input_statement",
          "name": "SUBSTACK"
        }
      ],
      "args2": [
        {
          "type": "field_image",
          "src": Blockly.mainWorkspace.options.pathToMedia + "repeat.svg",
          "width": 24,
          "height": 24,
          "alt": "*",
          "flip_rtl": true
        }
      ],
      "category": Blockly.Categories.control,
      "extensions": ["colours_control", "shape_statement"]
    });
  }
};

Blockly.Blocks['control_while'] = {
  /**
   * Block to repeat until a condition becomes false.
   * (This is an obsolete "hacked" block, for compatibility with 2.0.)
   */
  init: function() {
    this.jsonInit({
      "message0": Blockly.Msg.CONTROL_WHILE,
      "message1": "%1",
      "message2": "%1",
      "lastDummyAlign2": "RIGHT",
      "args0": [
        {
          "type": "input_value",
          "name": "CONDITION",
          "check": "Boolean"
        }
      ],
      "args1": [
        {
          "type": "input_statement",
          "name": "SUBSTACK"
        }
      ],
      "args2": [
        {
          "type": "field_image",
          "src": Blockly.mainWorkspace.options.pathToMedia + "repeat.svg",
          "width": 24,
          "height": 24,
          "alt": "*",
          "flip_rtl": true
        }
      ],
      "category": Blockly.Categories.control,
      "extensions": ["colours_control", "shape_statement"]
    });
  }
};

Blockly.Blocks['control_for_each'] = {
  /**
   * Block for for-each. This is an obsolete block that is implemented for
   * compatibility with Scratch 2.0 projects.
   * @this Blockly.Block
   */
  init: function() {
    this.jsonInit({
      "type": "control_for_each",
      "message0": Blockly.Msg.CONTROL_FOREACH,
      "message1": "%1",
      "args0": [
        {
          "type": "field_variable",
          "name": "VARIABLE"
        },
        {
          "type": "input_value",
          "name": "VALUE"
        }
      ],
      "args1": [
        {
          "type": "input_statement",
          "name": "SUBSTACK"
        }
      ],
      "category": Blockly.Categories.control,
      "extensions": ["colours_control", "shape_statement"]
    });
  }
};

Blockly.Blocks['control_start_as_clone'] = {
  /**
   * Block for "when I start as a clone" hat.
   * @this Blockly.Block
   */
  init: function() {
    this.jsonInit({
      "id": "control_start_as_clone",
      "message0": Blockly.Msg.CONTROL_STARTASCLONE,
      "args0": [
      ],
      "category": Blockly.Categories.control,
      "extensions": ["colours_control", "shape_hat"]
    });
  }
};

Blockly.Blocks['control_create_clone_of_menu'] = {
  /**
   * Create-clone drop-down menu.
   * @this Blockly.Block
   */
  init: function() {
    this.jsonInit({
      "message0": "%1",
      "args0": [
        {
          "type": "field_dropdown",
          "name": "CLONE_OPTION",
          "options": [
            [Blockly.Msg.CONTROL_CREATECLONEOF_MYSELF, '_myself_']
          ]
        }
      ],
      "extensions": ["colours_control", "output_string"]
    });
  }
};

Blockly.Blocks['control_create_clone_of'] = {
  /**
   * Block for "create clone of..."
   * @this Blockly.Block
   */
  init: function() {
    this.jsonInit({
      "id": "control_start_as_clone",
      "message0": Blockly.Msg.CONTROL_CREATECLONEOF,
      "args0": [
        {
          "type": "input_value",
          "name": "CLONE_OPTION"
        }
      ],
      "category": Blockly.Categories.control,
      "extensions": ["colours_control", "shape_statement"]
    });
  }
};

Blockly.Blocks['control_delete_this_clone'] = {
  /**
   * Block for "delete this clone."
   * @this Blockly.Block
   */
  init: function() {
    this.jsonInit({
      "message0": Blockly.Msg.CONTROL_DELETETHISCLONE,
      "args0": [
      ],
      "category": Blockly.Categories.control,
      "extensions": ["colours_control", "shape_end"]
    });
  }
};

Blockly.Blocks['control_get_counter'] = {
  /**
   * Block to get the counter value. This is an obsolete block that is
   * implemented for compatibility with Scratch 2.0 projects.
   * @this Blockly.Block
   */
  init: function() {
    this.jsonInit({
      "message0": Blockly.Msg.CONTROL_COUNTER,
      "category": Blockly.Categories.control,
      "extensions": ["colours_control", "output_number"]
    });
  }
};

Blockly.Blocks['control_incr_counter'] = {
  /**
   * Block to add one to the counter value. This is an obsolete block that is
   * implemented for compatibility with Scratch 2.0 projects.
   * @this Blockly.Block
   */
  init: function() {
    this.jsonInit({
      "message0": Blockly.Msg.CONTROL_INCRCOUNTER,
      "category": Blockly.Categories.control,
      "extensions": ["colours_control", "shape_statement"]
    });
  }
};

Blockly.Blocks['control_clear_counter'] = {
  /**
   * Block to clear the counter value. This is an obsolete block that is
   * implemented for compatibility with Scratch 2.0 projects.
   * @this Blockly.Block
   */
  init: function() {
    this.jsonInit({
      "message0": Blockly.Msg.CONTROL_CLEARCOUNTER,
      "category": Blockly.Categories.control,
      "extensions": ["colours_control", "shape_statement"]
    });
  }
};

Blockly.Blocks['control_all_at_once'] = {
  /**
   * Block to run the contained script. This is an obsolete block that is
   * implemented for compatibility with Scratch 2.0 projects. Note that
   * this was originally designed to run all of the contained blocks
   * (sequentially, like normal) within a single frame, but this feature
   * was removed in place of custom blocks marked "run without screen
   * refresh". The "all at once" block was changed to run the contained
   * blocks ordinarily, functioning the same way as an "if" block with a
   * reporter that is always true (e.g. "if 1 = 1"). Also note that the
   * Scratch 2.0 spec for this block is "warpSpeed", but the label shows
   * "all at once".
   * @this Blockly.Block
   */
  init: function() {
    this.jsonInit({
      "message0": Blockly.Msg.CONTROL_ALLATONCE,
      "message1": "%1", // Statement
      "args1": [
        {
          "type": "input_statement",
          "name": "SUBSTACK"
        }
      ],
      "category": Blockly.Categories.control,
      "extensions": ["colours_control", "shape_statement"]
    });
  }
};

/*
 * 以下是 Gandi 补的控制积木，设计见 gandi-gui-3.0/docs/core-blocks-design.md。
 */

Blockly.Blocks['control_isclone'] = {
  /**
   * Boolean: is this sprite a clone?
   * @this Blockly.Block
   */
  init: function() {
    this.jsonInit({
      "message0": Blockly.Msg.CONTROL_ISCLONE,
      "category": Blockly.Categories.control,
      "checkboxInFlyout": true,
      "extensions": ["colours_control", "output_boolean"]
    });
  }
};

Blockly.Blocks['control_target_id'] = {
  /**
   * Reporter: unique runtime ID of this sprite or clone.
   * @this Blockly.Block
   */
  init: function() {
    this.jsonInit({
      "message0": Blockly.Msg.CONTROL_TARGET_ID,
      "category": Blockly.Categories.control,
      "extensions": ["colours_control", "output_string"]
    });
  }
};

Blockly.Blocks['control_break'] = {
  /**
   * Leave the innermost loop around this block.
   * @this Blockly.Block
   */
  init: function() {
    this.jsonInit({
      "message0": Blockly.Msg.CONTROL_BREAK,
      "category": Blockly.Categories.control,
      "extensions": ["colours_control", "shape_end"]
    });
  }
};

Blockly.Blocks['control_continue'] = {
  /**
   * Skip the rest of this pass through the innermost loop.
   * @this Blockly.Block
   */
  init: function() {
    this.jsonInit({
      "message0": Blockly.Msg.CONTROL_CONTINUE,
      "category": Blockly.Categories.control,
      "extensions": ["colours_control", "shape_end"]
    });
  }
};

Blockly.Blocks['control_warp'] = {
  /**
   * Run the blocks inside without redrawing the screen in between, the way a
   * custom block marked "run without screen refresh" runs its definition.
   * @this Blockly.Block
   */
  init: function() {
    this.jsonInit({
      "message0": Blockly.Msg.CONTROL_WARP,
      "message1": "%1", // Statement
      "args1": [
        {
          "type": "input_statement",
          "name": "SUBSTACK"
        }
      ],
      "category": Blockly.Categories.control,
      "extensions": ["colours_control", "shape_statement"]
    });
  }
};

/*
 * 以下是 Gandi 补的控制积木（原版增强，反馈 GANDI-936）。
 */

Blockly.Blocks['control_waitframes'] = {
  /**
   * Wait a number of frames.
   * @this Blockly.Block
   */
  init: function() {
    this.jsonInit({
      "message0": Blockly.Msg.CONTROL_WAITFRAMES,
      "args0": [
        {
          "type": "input_value",
          "name": "FRAMES"
        }
      ],
      "category": Blockly.Categories.control,
      "extensions": ["colours_control", "shape_statement"]
    });
  }
};

Blockly.Blocks['control_setclonelayer'] = {
  /**
   * Choose whether clones created from now on appear in front of or behind this sprite.
   * @this Blockly.Block
   */
  init: function() {
    this.jsonInit({
      "message0": Blockly.Msg.CONTROL_SETCLONELAYER,
      "args0": [
        {
          "type": "field_dropdown",
          "name": "FRONT_BACK",
          "options": [
            [Blockly.Msg.CONTROL_SETCLONELAYER_FRONT, 'front'],
            [Blockly.Msg.CONTROL_SETCLONELAYER_BEHIND, 'behind']
          ]
        }
      ],
      "category": Blockly.Categories.control,
      "extensions": ["colours_control", "shape_statement"]
    });
  }
};
