/**
 * @license
 * Visual Blocks Editor
 *
 * Copyright 2011 Google Inc.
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
 * @fileoverview Core JavaScript library for Blockly.
 * @author fraser@google.com (Neil Fraser)
 */
'use strict';

/**
 * The top level namespace used to access the Blockly library.
 * @namespace Blockly
 **/
goog.provide('Blockly');

goog.require('Blockly.BlockSvg.render');
goog.require('Blockly.DropDownDiv');
goog.require('Blockly.Events');
goog.require('Blockly.FieldAngle');
goog.require('Blockly.FieldCheckbox');
goog.require('Blockly.FieldColour');
goog.require('Blockly.FieldColourSlider');
// Date picker commented out since it increases footprint by 60%.
// Add it only if you need it.
//goog.require('Blockly.FieldDate');
goog.require('Blockly.FieldDropdown');
goog.require('Blockly.FieldIconMenu');
goog.require('Blockly.FieldImage');
goog.require('Blockly.FieldNote');
goog.require('Blockly.FieldTextInput');
goog.require('Blockly.FieldTextInputRemovable');
goog.require('Blockly.FieldTextDropdown');
goog.require('Blockly.FieldNumber');
goog.require('Blockly.FieldNumberDropdown');
goog.require('Blockly.FieldMatrix');
goog.require('Blockly.FieldVariable');
goog.require('Blockly.FieldVerticalSeparator');
goog.require('Blockly.Generator');
goog.require('Blockly.Msg');
goog.require('Blockly.Procedures');
goog.require('Blockly.ScratchMsgs');
goog.require('Blockly.Toolbox');
goog.require('Blockly.Touch');
goog.require('Blockly.WidgetDiv');
goog.require('Blockly.WorkspaceSvg');
goog.require('Blockly.constants');
goog.require('Blockly.inject');
goog.require('Blockly.utils');
goog.require('goog.color');

goog.require('Blockly.FieldXiguaWhiteBoardNote');
goog.require('Blockly.FieldXiguaMatrix');

// Turn off debugging when compiled.
/* eslint-disable no-unused-vars */
var CLOSURE_DEFINES = {'goog.DEBUG': false};
/* eslint-enable no-unused-vars */

/**
 * The main workspace most recently used.
 * Set by Blockly.WorkspaceSvg.prototype.markFocused
 * @type {Blockly.Workspace}
 */
Blockly.mainWorkspace = null;

/**
 * Currently selected block.
 * @type {Blockly.Block}
 */
Blockly.selected = null;

/**
 * All of the connections on blocks that are currently being dragged.
 * @type {!Array.<!Blockly.Connection>}
 * @private
 */
Blockly.draggingConnections_ = [];

/**
 * Contents of the local clipboard.
 * @type {Element}
 * @private
 */
Blockly.clipboardXml_ = null;

/**
 * Source of the local clipboard.
 * @type {Blockly.WorkspaceSvg}
 * @private
 */
Blockly.clipboardSource_ = null;

/**
 * Where the pointer was last seen, in client coordinates.  A paste lands under
 * it; see Blockly.pasteTarget_.
 * @type {?{clientX: number, clientY: number}}
 * @private
 */
Blockly.lastPointer_ = null;

/**
 * Remember where the pointer is.  Bound once for the document; see
 * Blockly.inject.bindDocumentEvents_.
 * @param {!Event} e A pointer move.
 * @private
 */
Blockly.trackPointer_ = function(e) {
  Blockly.lastPointer_ = {clientX: e.clientX, clientY: e.clientY};
};

/**
 * Where a paste goes: the workspace under the pointer, with the top-left
 * corner of what was copied at the pointer.
 *
 * Pasting used to put the copy back where the original was, one step down and
 * to the right.  By the time of the paste that place is often scrolled out of
 * view, or in another page or sprite altogether, so the copy appeared
 * somewhere the user was not looking -- or seemed not to appear at all.  The
 * pointer is where they are looking.
 *
 * Only a workspace that takes key presses counts (not a palette, a flyout or
 * a read-only one), and only when nothing else is on top of it at the
 * pointer: a floating panel over the scripts, or the palette's own flyout,
 * would otherwise swallow the paste into the workspace underneath.
 * @return {?{workspace: !Blockly.WorkspaceSvg, at: !goog.math.Coordinate}}
 *     Null when the pointer is not over such a workspace.
 * @private
 */
Blockly.pasteTarget_ = function() {
  var pointer = Blockly.lastPointer_;
  if (!pointer) {
    return null;
  }
  var hit = document.elementFromPoint(pointer.clientX, pointer.clientY);
  if (!hit) {
    return null;
  }
  var onPalette = goog.dom.getAncestor(hit, function(node) {
    return !!node.classList && (node.classList.contains('blocklyFlyout') ||
        node.classList.contains('blocklyToolboxDiv'));
  }, true);
  if (onPalette) {
    return null;
  }
  var all = Blockly.Workspace.getAll();
  for (var i = 0; i < all.length; i++) {
    var ws = all[i];
    if (!Blockly.keyboardCanTake_(ws) || ws.options.readOnly) {
      continue;
    }
    var div = ws.getInjectionDiv();
    if (div && div.contains(hit)) {
      return {
        workspace: ws,
        at: Blockly.utils.getMouseVectorPosition(pointer, ws)
      };
    }
  }
  return null;
};

/**
 * Cached value for whether 3D is supported.
 * @type {!boolean}
 * @private
 */
Blockly.cache3dSupported_ = null;

/**
 * Convert a hue (HSV model) into an RGB hex triplet.
 * @param {number} hue Hue on a colour wheel (0-360).
 * @return {string} RGB code, e.g. '#5ba65b'.
 */
Blockly.hueToRgb = function(hue) {
  return goog.color.hsvToHex(hue, Blockly.HSV_SATURATION,
      Blockly.HSV_VALUE * 255);
};

/**
 * Returns the dimensions of the specified SVG image.
 * @param {!Element} svg SVG image.
 * @return {!Object} Contains width and height properties.
 */
Blockly.svgSize = function(svg) {
  return {
    width: svg.cachedWidth_,
    height: svg.cachedHeight_
  };
};

/**
 * Size the workspace when the contents change.  This also updates
 * scrollbars accordingly.
 * @param {!Blockly.WorkspaceSvg} workspace The workspace to resize.
 */
Blockly.resizeSvgContents = function(workspace) {
  workspace.resizeContents();
};

/**
 * Size the SVG image to completely fill its container. Call this when the view
 * actually changes sizes (e.g. on a window resize/device orientation change).
 * See Blockly.resizeSvgContents to resize the workspace when the contents
 * change (e.g. when a block is added or removed).
 * Record the height/width of the SVG image.
 * @param {!Blockly.WorkspaceSvg} workspace Any workspace in the SVG.
 */
Blockly.svgResize = function(workspace) {
  var mainWorkspace = workspace;
  while (mainWorkspace.options.parentWorkspace) {
    mainWorkspace = mainWorkspace.options.parentWorkspace;
  }
  var svg = mainWorkspace.getParentSvg();
  var div = svg.parentNode;
  if (!div) {
    // Workspace deleted, or something.
    return;
  }
  var width = div.offsetWidth;
  var height = div.offsetHeight;
  if (svg.cachedWidth_ != width) {
    svg.setAttribute('width', width + 'px');
    svg.cachedWidth_ = width;
  }
  if (svg.cachedHeight_ != height) {
    svg.setAttribute('height', height + 'px');
    svg.cachedHeight_ = height;
  }
  mainWorkspace.resize();
};

/**
 * The workspace the keyboard acts on: the last one focused that holds scripts.
 *
 * Not a palette: see WorkspaceSvg.markFocused.
 * @type {Blockly.WorkspaceSvg}
 */
Blockly.editWorkspace = null;

/**
 * The workspace a key press should be applied to.
 *
 * Blockly.mainWorkspace is whichever workspace was touched last, which in an
 * editor with a palette window of its own is the palette for as long as the
 * user is taking blocks out of it.  Undo, delete, copy and paste all belong to
 * the workspace holding the scripts.
 *
 * @return {Blockly.WorkspaceSvg} The workspace to act on, or null.
 * @private
 */
Blockly.keyboardWorkspace_ = function() {
  if (Blockly.keyboardCanTake_(Blockly.editWorkspace)) {
    return Blockly.editWorkspace;
  }
  if (Blockly.keyboardCanTake_(Blockly.mainWorkspace)) {
    return Blockly.mainWorkspace;
  }
  /*
   * Nothing has been focused yet, or the last thing focused was a palette.
   *
   * Giving up here is what made Delete and Ctrl+Z do nothing at all after a
   * drag out of the palette: the palette was the last workspace touched and
   * the editor had never been clicked, so there was no answer.  Look for a
   * workspace that holds scripts, preferring one the pointer has been in.
   */
  var all = Blockly.Workspace.getAll();
  var fallback = null;
  for (var i = 0; i < all.length; i++) {
    if (!Blockly.keyboardCanTake_(all[i])) {
      continue;
    }
    if (all[i].isWorkspaceFocused) {
      return all[i];
    }
    if (!fallback) {
      fallback = all[i];
    }
  }
  return fallback;
};

/**
 * Whether a workspace is one the keyboard can act on: on screen, holding
 * scripts, and not a palette or a flyout.
 * @param {Blockly.Workspace} ws The workspace to consider.
 * @return {boolean} True if key presses belong to it.
 * @private
 */
Blockly.keyboardCanTake_ = function(ws) {
  if (!ws || !ws.rendered || ws.isFlyout || ws.disposed_ || !ws.options ||
      ws.options.paletteMode || (ws.isVisible && !ws.isVisible())) {
    return false;
  }
  // 多面板编辑器里，被别的面板盖住或折叠掉的工作区仍然「渲染着、可见」，但它在
  // 屏幕上没有尺寸，不能接管按键。
  var div = ws.getInjectionDiv && ws.getInjectionDiv();
  return !!(div && div.isConnected && div.getClientRects().length &&
      div.getBoundingClientRect().width && div.getBoundingClientRect().height);
};

/**
 * The key combinations the workspace acts on, and how a host changes them.
 *
 * These used to be written into onKeyDown_ as key codes -- `e.keyCode == 67`
 * for copy, and so on -- which made them unchangeable: an editor that wanted
 * to let people pick their own keys had no way in short of replacing the
 * handler.  Now every one of them is a named action with a list of
 * combinations, and a host replaces the list.
 *
 * A combination is written the way `Blockly.Keys.comboOf` writes it:
 * modifiers in a fixed order, then the key, all lower case and joined with
 * "+".  `ctrl+shift+z`.  An action can answer to more than one, which is how
 * the defaults cover both Ctrl and Cmd, and both Delete and Backspace.
 *
 * The defaults are what Scratch has always used, so a workspace that nobody
 * configures behaves exactly as before.
 */
Blockly.Keys = {};

/**
 * Out of the box, each action and the combinations it answers to.
 * @type {!Object.<string, !Array.<string>>}
 */
Blockly.Keys.DEFAULTS = {
  'undo': ['ctrl+z', 'meta+z'],
  'redo': ['ctrl+shift+z', 'meta+shift+z'],
  'copy': ['ctrl+c', 'meta+c'],
  'cut': ['ctrl+x', 'meta+x'],
  'paste': ['ctrl+v', 'meta+v'],
  'delete': ['delete', 'backspace'],
  'createFrame': ['ctrl+a', 'meta+a'],
  'cancel': ['escape']
};

/**
 * What the host has asked for, per action.  Absent means "use the default".
 * @type {!Object.<string, !Array.<string>>}
 * @private
 */
Blockly.Keys.bindings_ = {};

/**
 * Change what an action answers to.
 *
 * @param {!Object.<string, (string|Array.<string>)>} map Action name to a
 *     combination, or a list of them.  An empty string or empty list means the
 *     action has no key at all.  Unknown names are ignored, so a host can hand
 *     over its whole table without knowing which parts this library uses.
 */
Blockly.Keys.set = function(map) {
  for (var action in map) {
    if (!Object.prototype.hasOwnProperty.call(Blockly.Keys.DEFAULTS, action)) {
      continue;
    }
    var value = map[action];
    // Array.isArray, not goog.isArray: the Closure Library dropped that one,
    // and calling it threw right here -- which a host cannot see, because the
    // throw happens inside its own "apply my key settings" call.
    var list = Array.isArray(value) ? value : (value ? [value] : []);
    var clean = [];
    for (var i = 0; i < list.length; i++) {
      if (list[i]) {
        clean.push(String(list[i]).toLowerCase());
      }
    }
    Blockly.Keys.bindings_[action] = clean;
  }
};

/**
 * Put every action back to its default combination.
 */
Blockly.Keys.reset = function() {
  Blockly.Keys.bindings_ = {};
};

/**
 * Write a key event as a combination string.
 * @param {!Event} e A key event.
 * @return {string} The combination, or '' while only modifiers are held.
 */
Blockly.Keys.comboOf = function(e) {
  var parts = [];
  if (e.ctrlKey) {
    parts.push('ctrl');
  }
  if (e.altKey) {
    parts.push('alt');
  }
  if (e.shiftKey) {
    parts.push('shift');
  }
  if (e.metaKey) {
    parts.push('meta');
  }
  var key = String(e.key || '').toLowerCase();
  if (!key || key == 'control' || key == 'alt' || key == 'shift' ||
      key == 'meta') {
    // Nothing but modifiers so far; the combination is not finished.
    return '';
  }
  parts.push(key);
  return parts.join('+');
};

/**
 * Whether this key event is the one an action answers to.
 * @param {string} action The action's name.
 * @param {!Event} e A key event.
 * @return {boolean} True if the event matches.
 */
Blockly.Keys.is = function(action, e) {
  var combos = Object.prototype.hasOwnProperty.call(Blockly.Keys.bindings_, action) ?
      Blockly.Keys.bindings_[action] : Blockly.Keys.DEFAULTS[action];
  if (!combos || !combos.length) {
    return false;
  }
  var combo = Blockly.Keys.comboOf(e);
  return !!combo && combos.indexOf(combo) != -1;
};

/**
 * Handle a key-down on SVG drawing surface. Does nothing if the main workspace is not visible.
 * @param {!Event} e Key down event.
 * @private
 */
// TODO (https://github.com/google/blockly/issues/1998) handle cases where there are multiple workspaces
// and non-main workspaces are able to accept input.
Blockly.onKeyDown_ = function(e) {
  // 宿主说这次按键不属于积木区（比如用户正在造型、声音或对话框里操作），或者别处已经
  // 处理过了，就不要再动工作区。多个面板同时响应 Ctrl+Z 就是这样来的。
  if (e.defaultPrevented ||
      (Blockly.Keys.canHandleEvent && !Blockly.Keys.canHandleEvent(e))) {
    return;
  }
  const keyWorkspace = Blockly.keyboardWorkspace_();
  if (!keyWorkspace) {
    return;
  }
  const {options, isWorkspaceFocused} = keyWorkspace;
  if (options.readOnly || Blockly.utils.isTargetInput(e)
      || (keyWorkspace.rendered && !keyWorkspace.isVisible())) {
    // No key actions on readonly workspaces.
    // When focused on an HTML text input widget, don't trap any keys.
    // Ignore keypresses on rendered workspaces that have been explicitly
    // hidden.
    return;
  }
  let deleteTarget = false;
  /*
   * Which combination does what is a table now; see Blockly.Keys.
   *
   * The order below matters where two actions could answer to the same
   * combination -- somebody is free to bind copy and paste to the same keys,
   * and then the first one listed wins rather than both running.
   */
  const batchBusy = () => !!(Blockly.batchSelectedElements &&
      (Object.keys(Blockly.batchSelectedElements[0]).length > 0 ||
      Object.keys(Blockly.batchSelectedElements[1]).length > 0));
  const gestureBusy = () => keyWorkspace.isDragging() || keyWorkspace.resizingFrame;

  if (Blockly.Keys.is('cancel', e)) {
    // Closes the context menu and any drop-down, and gives up on drawing a
    // frame.
    Blockly.hideChaff();
    Blockly.DropDownDiv.hide();
    keyWorkspace.setWaitingCreateFrameEnabled(false);
  } else if (Blockly.Keys.is('createFrame', e)) {
    if (Blockly.locked || !options.frames || !isWorkspaceFocused || gestureBusy()) {
      return;
    }
    // Ctrl+A is select-all in the browser, and this is not that.
    e.preventDefault();
    keyWorkspace.setWaitingCreateFrameEnabled(true);
  } else if (Blockly.Keys.is('delete', e)) {
    // Stop the browser from going back to the previous page.  Done first so
    // that an error further down cannot cost anybody their work.
    e.preventDefault();
    if (batchBusy() || gestureBusy()) {
      return;
    }
    if (Blockly.selected && Blockly.selected.isDeletable()) {
      deleteTarget = true;
    }
  } else if (Blockly.Keys.is('copy', e)) {
    if (batchBusy() || gestureBusy()) {
      return;
    }
    // Immovable or undeletable blocks are not copied: the next step is a
    // paste, which would put more of them on the workspace.
    if (Blockly.selected && Blockly.selected.isDeletable() &&
        Blockly.selected.isMovable()) {
      Blockly.hideChaff();
      Blockly.copy_(Blockly.selected);
      Blockly.clipboardBatchElements = null;
    }
  } else if (Blockly.Keys.is('cut', e)) {
    if (batchBusy() || gestureBusy()) {
      return;
    }
    // Not in a flyout: there is nothing there to cut, and copying it would
    // only lead to a paste of something the palette still has.
    if (Blockly.selected && Blockly.selected.isDeletable() &&
        Blockly.selected.isMovable() && !Blockly.selected.workspace.isFlyout) {
      Blockly.copy_(Blockly.selected);
      deleteTarget = true;
    }
  } else if (Blockly.Keys.is('paste', e)) {
    if (batchBusy() || gestureBusy()) {
      return;
    }
    if (Blockly.clipboardBatchElements && Blockly.clipboardBatchElements.length > 0) {
      return;
    }
    if (Blockly.clipboardXml_) {
      Blockly.Events.setGroup(true);
      // Under the pointer when it is over a workspace; see pasteTarget_.
      var target = Blockly.pasteTarget_();
      // Otherwise where it came from.  Pasting always pastes to the main
      // workspace, even if the copy started in a flyout workspace.
      var workspace = target ? target.workspace : Blockly.clipboardSource_;
      if (workspace && workspace.isFlyout) {
        workspace = workspace.targetWorkspace;
      }
      // A palette is not somewhere a paste can land: the block would be built
      // in a workspace that shows nothing but the palette itself.
      if (!workspace || (workspace.options && workspace.options.paletteMode)) {
        workspace = keyWorkspace;
      }
      workspace.paste(Blockly.clipboardXml_, target ? target.at : undefined);
      Blockly.Events.setGroup(false);
    }
  } else if (Blockly.Keys.is('undo', e) || Blockly.Keys.is('redo', e)) {
    if (batchBusy() || gestureBusy()) {
      return;
    }
    Blockly.hideChaff();
    keyWorkspace.undo(Blockly.Keys.is('redo', e));
  }
  // Common code for delete and cut.
  // Don't delete in the flyout.
  if (deleteTarget && !Blockly.selected.workspace.isFlyout) {
    Blockly.Events.setGroup(true);
    Blockly.hideChaff();
    if (Blockly.selected instanceof Blockly.Frame) {
      Blockly.selected.dispose();
    } else {
      if (Blockly.selected instanceof Blockly.BlockSvg) {
        const block = Blockly.selected;
        // 删自制积木的定义走公用那道闸（见 Procedures.canDeleteDefinition）：
        // 从前这里只数本工作区里的调用，全局积木被别的角色用着也照删不误。
        if (block.type === Blockly.PROCEDURES_DEFINITION_BLOCK_TYPE &&
            !Blockly.Procedures.canDeleteDefinition(block, function() {
              // 调用都删干净了，再来一次；这一回那道闸会放行
              Blockly.Events.setGroup(true);
              block.dispose(/* heal */ true, true);
              Blockly.Events.setGroup(false);
            })) {
          Blockly.Events.setGroup(false);
          return;
        }
      }
      Blockly.selected.dispose(/* heal */ true, true);
    }
    Blockly.Events.setGroup(false);
  }
};

/**
 * Copy a block or workspace comment onto the local clipboard.
 * @param {!Blockly.Block | !Blockly.WorkspaceComment} toCopy Block or Workspace Comment
 *    to be copied.
 * @private
 */
Blockly.copy_ = function(toCopy) {
  if (toCopy.isComment) {
    var xml = toCopy.toXmlWithXY();
  } else if (toCopy instanceof Blockly.Frame) {
    var xml = Blockly.Xml.frameToDom(toCopy, true);
  } else {
    var xml = Blockly.Xml.blockToDom(toCopy);
    // Encode start position in XML.
    var xy = toCopy.getRelativeToSurfaceXY();
    xml.setAttribute('x', toCopy.RTL ? -xy.x : xy.x);
    xml.setAttribute('y', xy.y);
  }
  Blockly.clipboardXml_ = xml;
  Blockly.clipboardSource_ = toCopy.workspace;
};

/**
 * Duplicate this block and its children, or a workspace comment.
 * @param {!Blockly.Block | !Blockly.WorkspaceComment} toDuplicate Block or
 *     Workspace Comment to be copied.
 * @private
 */
Blockly.duplicate_ = function(toDuplicate) {
  // Save the clipboard.
  var clipboardXml = Blockly.clipboardXml_;
  var clipboardSource = Blockly.clipboardSource_;

  // Create a duplicate via a copy/paste operation.
  Blockly.copy_(toDuplicate);
  toDuplicate.workspace.paste(Blockly.clipboardXml_);

  // Restore the clipboard.
  Blockly.clipboardXml_ = clipboardXml;
  Blockly.clipboardSource_ = clipboardSource;
};

/**
 * Cancel the native context menu, unless the focus is on an HTML input widget.
 * @param {!Event} e Mouse down event.
 * @private
 */
Blockly.onContextMenu_ = function(e) {
  if (!Blockly.utils.isTargetInput(e)) {
    // When focused on an HTML text input widget, don't cancel the context menu.
    e.preventDefault();
  }
};

/**
 * Close tooltips, context menus, dropdown selections, etc.
 * @param {boolean=} opt_allowToolbox If true, don't close the toolbox.
 */
Blockly.hideChaff = function(opt_allowToolbox) {
  Blockly.hideChaffInternal_(opt_allowToolbox);
  Blockly.WidgetDiv.hide(true);
};

/**
 * Close tooltips, context menus, dropdown selections, etc.
 * For some elements (e.g. field text inputs), rather than hiding, it will
 * move them.
 * @param {boolean=} opt_allowToolbox If true, don't close the toolbox.
 */
Blockly.hideChaffOnResize = function(opt_allowToolbox) {
  Blockly.Tooltip.hide();
  // 移动端数字小键盘挂在 DropDownDiv 上，软键盘/地址栏触发 resize 时不要直接关掉（#575）。
  var ddOwner = Blockly.DropDownDiv && Blockly.DropDownDiv.owner_;
  var keepNumberPad = ddOwner && Blockly.FieldNumber &&
      (ddOwner instanceof Blockly.FieldNumber);
  var active = document.activeElement;
  var dd = Blockly.DropDownDiv;
  var keepSearch = dd && dd.owner_ && active &&
      (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA') &&
      dd.DIV_ && dd.DIV_.contains(active);
  if (keepSearch) {
    // 可搜索下拉框里正在输入时，软键盘引起的 resize 只重新定位（GANDI-898）。
    dd.repositionForWindowResize();
  } else if (!keepNumberPad) {
    Blockly.DropDownDiv.hideWithoutAnimation();
  }
  if (!opt_allowToolbox) {
    var workspace = Blockly.getMainWorkspace();
    if (workspace && workspace.toolbox_ &&
        workspace.toolbox_.flyout_ &&
        workspace.toolbox_.flyout_.autoClose) {
      workspace.toolbox_.clearSelection();
    }
  }
  Blockly.WidgetDiv.repositionForWindowResize();
};

/**
 * Does a majority of the work for hideChaff including tooltips, dropdowns,
 * toolbox, etc. It does not deal with the WidgetDiv.
 * @param {boolean=} opt_allowToolbox If true, don't close the toolbox.
 * @private
 */
Blockly.hideChaffInternal_ = function(opt_allowToolbox) {
  Blockly.Tooltip.hide();
  Blockly.DropDownDiv.hideWithoutAnimation();
  if (!opt_allowToolbox) {
    var workspace = Blockly.getMainWorkspace();
    if (workspace && workspace.toolbox_ &&
        workspace.toolbox_.flyout_ &&
        workspace.toolbox_.flyout_.autoClose) {
      workspace.toolbox_.clearSelection();
    }
  }
};

/**
 * Returns the main workspace.  Returns the last used main workspace (based on
 * focus).  Try not to use this function, particularly if there are multiple
 * Blockly instances on a page.
 * @return {!Blockly.Workspace} The main workspace.
 */
Blockly.getMainWorkspace = function() {
  return Blockly.mainWorkspace;
};

/**
 * Wrapper to window.alert() that app developers may override to
 * provide alternatives to the modal browser window.
 * @param {string} message The message to display to the user.
 * @param {function()=} opt_callback The callback when the alert is dismissed.
 */
Blockly.alert = function(message, opt_callback) {
  window.alert(message);
  if (opt_callback) {
    opt_callback();
  }
};

/**
 * Wrapper to window.confirm() that app developers may override to
 * provide alternatives to the modal browser window.
 * @param {string} message The message to display to the user.
 * @param {!function(boolean)} callback The callback for handling user response.
 */
Blockly.confirm = function(message, callback) {
  callback(window.confirm(message));
};

/**
 * Wrapper to window.prompt() that app developers may override to provide
 * alternatives to the modal browser window. Built-in browser prompts are
 * often used for better text input experience on mobile device. We strongly
 * recommend testing mobile when overriding this.
 * @param {string} message The message to display to the user.
 * @param {string} defaultValue The value to initialize the prompt with.
 * @param {!function(string)} callback The callback for handling user response.
 * @param {?string} _opt_title An optional title for the prompt.
 * @param {?string} _opt_varType An optional variable type for variable specific
 *     prompt behavior.
 */
Blockly.prompt = function(message, defaultValue, callback, _opt_title,
    _opt_varType) {
  // opt_title and opt_varType are unused because we only need them to pass
  // information to the scratch-gui, which overwrites this function
  callback(window.prompt(message, defaultValue));
};

/**
 * A callback for status buttons. The window.alert is here for testing and
 * should be overridden.
 * @param {string} id An identifier.
 */
Blockly.statusButtonCallback = function(id) {
  window.alert('status button was pressed for ' + id);
};

/**
 * Refresh the visual state of a status button in all extension category headers.
 * @param {Blockly.Workspace} workspace A workspace.
 */
Blockly.refreshStatusButtons = function(workspace) {
  var buttons = workspace.getFlyout().buttons_;
  for (var i = 0; i < buttons.length; i++) {
    if (buttons[i] instanceof Blockly.FlyoutExtensionCategoryHeader) {
      buttons[i].refreshStatus();
    }
  }
};

/**
 * Helper function for defining a block from JSON.  The resulting function has
 * the correct value of jsonDef at the point in code where jsonInit is called.
 * @param {!Object} jsonDef The JSON definition of a block.
 * @return {function()} A function that calls jsonInit with the correct value
 *     of jsonDef.
 * @private
 */
Blockly.jsonInitFactory_ = function(jsonDef) {
  return function() {
    this.jsonInit(jsonDef);
  };
};

/**
 * Define blocks from an array of JSON block definitions, as might be generated
 * by the Blockly Developer Tools.
 * @param {!Array.<!Object>} jsonArray An array of JSON block definitions.
 */
Blockly.defineBlocksWithJsonArray = function(jsonArray) {
  for (var i = 0; i < jsonArray.length; i++) {
    var elem = jsonArray[i];
    if (!elem) {
      console.warn(
          'Block definition #' + i + ' in JSON array is ' + elem + '. ' +
          'Skipping.');
    } else {
      var typename = elem.type;
      if (typename == null || typename === '') {
        console.warn(
            'Block definition #' + i +
            ' in JSON array is missing a type attribute. Skipping.');
      } else {
        // if (Blockly.Blocks[typename]) {
        //   console.warn(
        //       'Block definition #' + i + ' in JSON array' +
        //       ' overwrites prior definition of "' + typename + '".');
        // }
        Blockly.Blocks[typename] = {
          init: Blockly.jsonInitFactory_(elem)
        };
      }
    }
  }
};

/**
 * Bind an event to a function call.  When calling the function, verifies that
 * it belongs to the touch stream that is currently being processed, and splits
 * multitouch events into multiple events as needed.
 * @param {!EventTarget} node Node upon which to listen.
 * @param {string} name Event name to listen to (e.g. 'mousedown').
 * @param {Object} thisObject The value of 'this' in the function.
 * @param {!Function} func Function to call when event is triggered.
 * @param {boolean=} opt_noCaptureIdentifier True if triggering on this event
 *     should not block execution of other event handlers on this touch or other
 *     simultaneous touches.
 * @param {boolean=} opt_noPreventDefault True if triggering on this event
 *     should prevent the default handler.  False by default.  If
 *     opt_noPreventDefault is provided, opt_noCaptureIdentifier must also be
 *     provided.
 * @return {!Array.<!Array>} Opaque data that can be passed to unbindEvent_.
 */
Blockly.bindEventWithChecks_ = function(node, name, thisObject, func,
    opt_noCaptureIdentifier, opt_noPreventDefault) {
  /*
   * 这一次派发有没有真的处理掉。
   *
   * 原来这个变量声明在闭包外、而且只置 true 从不复位 —— 第一次处理过之后，
   * 后面每一个 touch 事件都会被 preventDefault，包括那些 shouldHandleEvent
   * 明明判定要忽略的。默认行为链就此断掉，表现是拖动拼接之后整个工作区都没了
   * 反应。改成每次派发前归零。
   */
  var handled = false;
  var wrapFunc = function(e) {
    handled = false;
    var captureIdentifier = !opt_noCaptureIdentifier;
    // Handle each touch point separately.  If the event was a mouse event, this
    // will hand back an array with one element, which we're fine handling.
    var events = Blockly.Touch.splitEventByTouches(e);
    for (var i = 0, event; event = events[i]; i++) {
      if (captureIdentifier && !Blockly.Touch.shouldHandleEvent(event)) {
        continue;
      }
      Blockly.Touch.setClientFromTouch(event);
      if (thisObject) {
        func.call(thisObject, event);
      } else {
        func(event);
      }
      handled = true;
    }
  };

  node.addEventListener(name, wrapFunc, false);
  var bindData = [[node, name, wrapFunc]];

  // Add equivalent touch event.
  if (name in Blockly.Touch.TOUCH_MAP) {
    var touchWrapFunc = function(e) {
      wrapFunc(e);
      // Calling preventDefault stops the browser from scrolling/zooming the
      // page.
      var preventDef = !opt_noPreventDefault;
      if (handled && preventDef) {
        e.preventDefault();
      }
    };
    for (var i = 0, type; type = Blockly.Touch.TOUCH_MAP[name][i]; i++) {
      node.addEventListener(type, touchWrapFunc, false);
      bindData.push([node, type, touchWrapFunc]);
    }
  }
  return bindData;
};


/**
 * Bind an event to a function call.  Handles multitouch events by using the
 * coordinates of the first changed touch, and doesn't do any safety checks for
 * simultaneous event processing.
 * @deprecated in favor of bindEventWithChecks_, but preserved for external
 * users.
 * @param {!EventTarget} node Node upon which to listen.
 * @param {string} name Event name to listen to (e.g. 'mousedown').
 * @param {Object} thisObject The value of 'this' in the function.
 * @param {!Function} func Function to call when event is triggered.
 * @return {!Array.<!Array>} Opaque data that can be passed to unbindEvent_.
 * @private
 */
Blockly.bindEvent_ = function(node, name, thisObject, func) {
  var wrapFunc = function(e) {
    if (thisObject) {
      func.call(thisObject, e);
    } else {
      func(e);
    }
  };

  node.addEventListener(name, wrapFunc, false);
  var bindData = [[node, name, wrapFunc]];

  // Add equivalent touch event.
  if (name in Blockly.Touch.TOUCH_MAP) {
    var touchWrapFunc = function(e) {
      // Punt on multitouch events.
      if (e.changedTouches.length == 1) {
        // Map the touch event's properties to the event.
        var touchPoint = e.changedTouches[0];
        e.clientX = touchPoint.clientX;
        e.clientY = touchPoint.clientY;
      }
      wrapFunc(e);

      // Stop the browser from scrolling/zooming the page.
      e.preventDefault();
    };
    for (var i = 0, type; type = Blockly.Touch.TOUCH_MAP[name][i]; i++) {
      node.addEventListener(type, touchWrapFunc, false);
      bindData.push([node, type, touchWrapFunc]);
    }
  }
  return bindData;
};

/**
 * Unbind one or more events event from a function call.
 * @param {!Array.<!Array>} bindData Opaque data from bindEvent_.
 *     This list is emptied during the course of calling this function.
 * @return {!Function} The function call.
 * @private
 */
Blockly.unbindEvent_ = function(bindData) {
  while (bindData.length) {
    var bindDatum = bindData.pop();
    var node = bindDatum[0];
    var name = bindDatum[1];
    var func = bindDatum[2];
    node.removeEventListener(name, func, false);
  }
  return func;
};

/**
 * Is the given string a number (includes negative and decimals).
 * @param {string} str Input string.
 * @return {boolean} True if number, false otherwise.
 */
Blockly.isNumber = function(str) {
  return !!str.match(/^\s*-?\d+(\.\d+)?\s*$/);
};

// IE9 does not have a console.  Create a stub to stop errors.
if (!goog.global['console']) {
  goog.global['console'] = {
    'log': function() {},
    'warn': function() {}
  };
}

// Export symbols that would otherwise be renamed by Closure compiler.
if (!goog.global['Blockly']) {
  goog.global['Blockly'] = {};
}
goog.global['Blockly']['getMainWorkspace'] = Blockly.getMainWorkspace;
