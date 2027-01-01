/**
 * @license
 * Visual Blocks Editor
 *
 * Copyright 2013 Google Inc.
 * https://developers.google.com/blockly/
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

/**
 * @fileoverview Combination text + drop-down field
 * @author tmickel@mit.edu (Tim Mickel)
 */
'use strict';

goog.provide('Blockly.FieldTextDropdown');

goog.require('Blockly.DropDownDiv');
goog.require('Blockly.FieldDropdown');
goog.require('Blockly.FieldTextInput');
goog.require('Blockly.WidgetDiv');


/**
 * Class for a combination text + drop-down field.
 * @param {string} text The initial content of the text field.
 * @param {(!Array.<!Array.<string>>|!Function)} menuGenerator An array of
 *     options for a dropdown list, or a function which generates these options.
 * @param {Function=} opt_validator An optional function that is called
 *     to validate any constraints on what the user entered.  Takes the new
 *     text as an argument and returns the accepted text or null to abort
 *     the change.
 * @param {RegExp=} opt_restrictor An optional regular expression to restrict
 *     typed text to. Text that doesn't match the restrictor will never show
 *     in the text field.
 * @extends {Blockly.FieldTextInput}
 * @constructor
 */
Blockly.FieldTextDropdown = function(text, menuGenerator, opt_validator, opt_restrictor) {
  this.menuGenerator_ = menuGenerator;
  Blockly.FieldDropdown.prototype.trimOptions_.call(this);
  Blockly.FieldTextDropdown.superClass_.constructor.call(this, text, opt_validator, opt_restrictor);
  this.addArgType('textdropdown');
};
goog.inherits(Blockly.FieldTextDropdown, Blockly.FieldTextInput);

/*
 * 带下拉的文本字段不截断、也不许换行。
 *
 * 它继承自 FieldTextInput，那边为了长文本打开的两个开关会**默认漏下来**，
 * 必须显式关掉：这个框的内容天然短，截了会让人以为值被改了；而多行输入对它
 * 更是没有意义（换行进不了值，只会把编辑器撑高）。
 */
Blockly.FieldTextDropdown.prototype.TRUNCATE_LONG_TEXT = false;
Blockly.FieldTextDropdown.prototype.MULTILINE_EDIT = false;
Blockly.FieldTextDropdown.prototype.dropdownFirst_ = true;
Blockly.FieldTextDropdown.prototype.CURSOR = 'pointer';

/**
 * Construct a FieldTextDropdown from a JSON arg object,
 * dereferencing any string table references.
 * @param {!Object} element A JSON object with options.
 * @returns {!Blockly.FieldTextDropdown} The new field instance.
 * @package
 * @nocollapse
 */
Blockly.FieldTextDropdown.fromJson = function(element) {
  var field =
      new Blockly.FieldTextDropdown(element['text'], element['options']);
  if (typeof element['spellcheck'] == 'boolean') {
    field.setSpellcheck(element['spellcheck']);
  }
  return field;
};

/**
 * Install this text drop-down field on a block.
 */
Blockly.FieldTextDropdown.prototype.init = function() {
  if (this.fieldGroup_) {
    // Text input + dropdown has already been initialized once.
    return;
  }
  if (this.dropdownFirst_) this.className_ += ' blocklyDropdownText';
  Blockly.FieldTextDropdown.superClass_.init.call(this);
  if (this.dropdownFirst_ && this.box_) {
    this.box_.setAttribute('rx', Blockly.BlockSvg.CORNER_RADIUS);
    this.box_.setAttribute('ry', Blockly.BlockSvg.CORNER_RADIUS);
    this.box_.setAttribute('stroke', this.sourceBlock_.getColourTertiary());
    this.box_.setAttribute('fill', this.sourceBlock_.getColour());
  }
  // Add dropdown arrow: "option ▾" (LTR) or "▾ אופציה" (RTL)
  // Positioned on render, after text size is calculated.
  if (!this.arrow_) {
    /** @type {Number} */
    this.arrowSize_ = 12;
    /** @type {Number} */
    this.arrowX_ = 0;
    /** @type {Number} */
    this.arrowY_ = 11;
    this.arrow_ = Blockly.utils.createSvgElement('image',
        {
          'height': this.arrowSize_ + 'px',
          'width': this.arrowSize_ + 'px'
        });
    this.arrow_.setAttributeNS('http://www.w3.org/1999/xlink',
        'xlink:href', Blockly.mainWorkspace.options.pathToMedia +
        (this.dropdownFirst_ ? 'dropdown-arrow.svg' : 'dropdown-arrow-dark.svg'));
    this.arrow_.style.cursor = 'pointer';
    this.fieldGroup_.appendChild(this.arrow_);
  }
  this.disableColourChange_ = !this.dropdownFirst_;
};

/**
 * 可输入下拉框当前的字色。只有使用普通文本输入框底色的扩展菜单需要单独设置。
 * @type {?string}
 * @private
 */
Blockly.FieldTextDropdown.prototype.textDropdownColour_ = null;

/**
 * 高级数据结构等扩展把可输入下拉菜单设成白色，让它看起来和普通文本输入框一样。
 * 默认的下拉文字和箭头是白色的，在这种底色上会看不见。这里按实际底色选择字色，
 * 同时供 SVG 和画布文字层使用；扩展分类色上的原生可输入下拉保持原样。
 * @param {string} fillColour 积木当前的底色。
 * @package
 */
Blockly.FieldTextDropdown.prototype.updateTextDropdownColour_ = function(fillColour) {
  var block = this.sourceBlock_;
  if (!this.dropdownFirst_ || !block || !this.textElement_) {
    return;
  }
  var colour = null;
  var background = this.box_ ? this.box_.getAttribute('fill') : fillColour;
  var isHex = function(value) {
    return typeof value == 'string' && /^#[0-9a-fA-F]{6}$/.test(value);
  };
  var same = function(a, b) {
    return typeof a == 'string' && typeof b == 'string' &&
        a.toUpperCase() === b.toUpperCase();
  };
  if (isHex(background)) {
    /*
     * fieldColoured_ 只在第一次上色时、且颜色恰好等于当时的输入框底色时才会记下。
     * 深色输入框主题下新建或重建的白色菜单没有这个标记，所以还要根据声明的颜色
     * 和当前实际底色判断。
     */
    var raw = block.colourRaw_;
    var inputStyle = block.fieldColoured_;
    if (!inputStyle && raw && same(raw[0], raw[1])) {
      inputStyle = (same(raw[0], '#FFFFFF') ||
          same(raw[0], Blockly.Colours.textField)) &&
          (block.isShadow() || !!this.box_);
    }
    var light = Blockly.BlockSvg.inkOn_(background) === '#000000';
    if (inputStyle || (light && !block.labelFill_)) {
      var inputText = Blockly.Colours.text || '#575E75';
      var readableInput = false;
      if (isHex(inputText)) {
        var a = Blockly.BlockSvg.luminance_(background);
        var b = Blockly.BlockSvg.luminance_(inputText);
        var ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        readableInput = ratio >= 4.5;
      }
      if (same(background, Blockly.Colours.textField) &&
          (readableInput || !isHex(inputText))) {
        colour = inputText;
      } else if (light) {
        if (readableInput) {
          colour = inputText;
        } else {
          // 主题的输入框文字不适合当前底色时，改用黑色或输入框常用的深灰色。
          colour = (a + 0.05) / (Blockly.BlockSvg.luminance_('#575E75') + 0.05) >= 4.5 ?
              '#575E75' : '#000000';
        }
      } else {
        colour = '#FFFFFF';
      }
    }
  }
  if (colour !== this.textDropdownColour_) {
    this.textDropdownColour_ = colour;
    if (colour) {
      this.textElement_.style.setProperty('fill', colour, 'important');
    } else {
      this.textElement_.style.removeProperty('fill');
    }
    if (block.workspace && block.workspace.textLayer) {
      block.workspace.textLayer.invalidate();
      block.workspace.textLayer.scheduleDraw();
    }
  }
  if (this.arrow_) {
    // 配色主题可以直接给文字指定颜色；箭头仍要根据实际底色选择深浅。
    var arrowLight = isHex(background) &&
        Blockly.BlockSvg.inkOn_(background) === '#000000';
    if (colour || (arrowLight && block.labelFill_)) {
      this.arrow_.style.filter = arrowLight ? 'brightness(0)' : 'none';
      this.textDropdownArrowColoured_ = true;
    } else if (this.textDropdownArrowColoured_) {
      this.arrow_.style.filter = '';
      this.textDropdownArrowColoured_ = false;
    }
  }
};

/**
 * Close the input widget if this input is being deleted.
 */
Blockly.FieldTextDropdown.prototype.dispose = function() {
  this.selectedItem = null;
  if (Blockly.DropDownDiv.owner_ === this) Blockly.DropDownDiv.hideWithoutAnimation();
  Blockly.FieldTextDropdown.superClass_.dispose.call(this);
};

// 只记按下的位置，是否真的点击由 Gesture 决定。拖动结束、销毁旧字段都不能夺走指针。
Blockly.FieldTextDropdown.prototype.onMouseDown_ = function(e) {
  this.arrowPressed_ = e.target === this.arrow_;
  Blockly.FieldTextDropdown.superClass_.onMouseDown_.call(this, e);
};

Blockly.FieldTextDropdown.prototype.showEditor_ = function() {
  if (this.dropDownOpen_ || Blockly.locked) return;
  if (this.dropdownFirst_ || this.arrowPressed_) {
    this.arrowPressed_ = false;
    this.showDropdown_();
  } else {
    Blockly.FieldTextDropdown.superClass_.showEditor_.call(this, null, null,
        true, function() {
          // When the drop-down arrow is clicked, hide text editor and show drop-down.
          Blockly.WidgetDiv.hide();
          this.showDropdown_();
          Blockly.Touch.clearTouchIdentifier();
        });
  }
};

// 自定义输入共用原生文本编辑器。可翻译的现有选项显示标签，未编辑时保留实际值。
Blockly.FieldTextDropdown.prototype.showCustomInput_ = function(query, options) {
  if (Blockly.locked || !this.sourceBlock_ || !this.sourceBlock_.workspace) return;
  var label = this.text_;
  for (var i = 0; i < options.length; i++) {
    if (this.isEqual(options[i][1], this.text_) && typeof options[i][0] == 'string') {
      label = options[i][0];
      break;
    }
  }
  Blockly.FieldTextDropdown.superClass_.showEditor_.call(this);
  var input = Blockly.FieldTextInput.htmlInput_;
  input.value = query || label;
  input.defaultValue = label;
  this.customEdited_ = !!query;
  this.resizeEditor_();
  input.select();
};

// 输入法还在选词时不提交。只在结束编辑时改字段，Esc 无修改，确认则只记一条撤销。
Blockly.FieldTextDropdown.prototype.onHtmlInputKeyDown_ = function(e) {
  if (this.dropdownFirst_) {
    if (e.isComposing || e.keyCode == 229) {
      e.stopPropagation();
      return;
    }
    if (e.keyCode == 27) this.customEdited_ = false;
  }
  Blockly.FieldTextDropdown.superClass_.onHtmlInputKeyDown_.call(this, e);
};

Blockly.FieldTextDropdown.prototype.onHtmlInputChange_ = function(e) {
  if (!this.dropdownFirst_) {
    Blockly.FieldTextDropdown.superClass_.onHtmlInputChange_.call(this, e);
    return;
  }
  if (e.type == 'input') {
    this.customEdited_ = true;
    this.resizeEditor_();
  }
};

Blockly.FieldTextDropdown.prototype.maybeSaveEdit_ = function(prefix) {
  if (!this.dropdownFirst_ || this.customEdited_) {
    Blockly.FieldTextDropdown.superClass_.maybeSaveEdit_.call(this, prefix);
  }
  this.customEdited_ = false;
};

Blockly.FieldTextDropdown.prototype.getOptions = Blockly.FieldDropdown.prototype.getOptions;
Blockly.FieldTextDropdown.prototype.isOptionListDynamic = Blockly.FieldDropdown.prototype.isOptionListDynamic;
Blockly.FieldTextDropdown.prototype.isEqual = Blockly.FieldDropdown.prototype.isEqual;
Blockly.FieldTextDropdown.prototype.boxFillAtRest_ = Blockly.FieldDropdown.prototype.boxFillAtRest_;
Blockly.FieldTextDropdown.prototype.onItemSelected = function(menu, item) {
  if (!this.dropdownFirst_) {
    Blockly.FieldDropdown.prototype.onItemSelected.call(this, menu, item);
    return;
  }
  var value = item.getValue();
  if (typeof value == 'function') value();
  else this.setText(this.callValidator(value));
};

/**
 * Position a drop-down arrow at the appropriate location at render-time.
 * See: Blockly.FieldDropDown.prototype.positionArrow.
 * @param {number} x X position the arrow is being rendered at, in px.
 * @return {number} Amount of space the arrow is taking up, in px.
 */
Blockly.FieldTextDropdown.prototype.positionArrow = Blockly.FieldDropdown.prototype.positionArrow;

/**
 * Create the dropdown menu.
 * @private
 */
Blockly.FieldTextDropdown.prototype.showDropdown_ = function() {
  this.value_ = this.getValue();
  this.selectedItem = null;
  Blockly.FieldDropdown.prototype.showEditor_.call(this);
};

/**
 * Callback when the drop-down menu is hidden.
 */
Blockly.FieldTextDropdown.prototype.onHide = Blockly.FieldDropdown.prototype.onHide;

Blockly.Field.register('field_textdropdown', Blockly.FieldTextDropdown);
