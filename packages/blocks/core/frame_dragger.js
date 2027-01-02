/**
 * @license
 * Visual Blocks Editor
 *
 * Copyright 2017 Google Inc.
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

'use strict';

goog.provide('Blockly.FrameDragger');

goog.require('goog.math.Coordinate');
goog.require('Blockly.Events.DragFrameOutside');
goog.require('Blockly.Events.EndFrameDrag');


/**
 * Class for a frame dragger.  It moves a frame, and the stacks it owns, around
 * the workspace while it is dragged by a mouse or touch.
 *
 * Nothing is moved for real until the drag ends: while it lasts the frame and
 * its stacks ride the drag surface, and at the end they are put back where
 * they were and moved with Frame.moveBy -- one path, the same events, whether
 * the frame was dragged, cleaned up or moved by an undo.
 * @param {!Blockly.Frame} frame The frame to drag.
 * @param {!Blockly.WorkspaceSvg} workspace The workspace to drag on.
 * @constructor
 */
Blockly.FrameDragger = function(frame, workspace) {
  /**
   * The frame being dragged.
   * @type {!Blockly.Frame}
   * @private
   */
  this.draggingFrame_ = frame;

  /**
   * The workspace on which the frame is being dragged.
   * @type {!Blockly.WorkspaceSvg}
   * @private
   */
  this.workspace_ = workspace;

  /**
   * Whether the dragged frame is outside of the workspace.  Kept so that events
   * fire only when this changes.
   * @type {boolean}
   * @private
   */
  this.wasOutside_ = false;

  /**
   * Where the frame's group was when the drag began, in workspace coordinates.
   * @type {!goog.math.Coordinate}
   * @private
   */
  this.startXY_ = frame.getFrameGroupRelativeXY();

  /**
   * How far the frame has been dragged, in workspace units.
   * @type {!goog.math.Coordinate}
   * @private
   */
  this.delta_ = new goog.math.Coordinate(0, 0);

  /**
   * Whether the frame would be deleted if dropped immediately.
   * @type {boolean}
   * @private
   */
  this.wouldDeleteFrame_ = false;

  /**
   * The palette the frame is over, if letting go now would throw it away there.
   * See paletteUnderPointer_.
   * @type {Blockly.WorkspaceSvg}
   * @private
   */
  this.palette_ = null;

  /**
   * Whether the drag actually started (a locked editor refuses it).
   * @type {boolean}
   * @private
   */
  this.started_ = false;

  /**
   * The icons (comments) on the stacks being dragged, and where they started.
   * Moving an icon moves the bubble that extends from it.
   * @type {!Array.<!Object>}
   * @private
   */
  this.iconData_ = [];

  /**
   * How far the workspace has scrolled under the frame while it was held
   * (wheel scrolling), in pixel units.  See scrolledBy.
   * @type {goog.math.Coordinate}
   * @private
   */
  this.dragDeltaOffset_ = null;
};

/**
 * Sever all links from this object.
 * @package
 */
Blockly.FrameDragger.prototype.dispose = function() {
  this.draggingFrame_ = null;
  this.workspace_ = null;
  this.iconData_ = [];
};

/**
 * Start dragging a frame.  This includes moving it to the drag surface.
 * @param {!Event} e The most recent move event.
 * @package
 */
Blockly.FrameDragger.prototype.startFrameDrag = function(e) {
  // Not the first injectionDiv in the document: with more than one
  // workspace on the page that is somebody else's.
  this.rootDiv = this.workspace_ && this.workspace_.getInjectionDiv ?
      this.workspace_.getInjectionDiv() :
      document.getElementsByClassName('injectionDiv')[0];
  var frame = this.draggingFrame_;
  if (Blockly.locked || !frame.workspace) {
    return;
  }
  if (!Blockly.Events.getGroup()) {
    Blockly.Events.setGroup(true);
  }
  Blockly.ColorSelector.hide();
  this.workspace_.setResizesEnabled(false);
  this.workspace_.setFrameToFront(frame);
  frame.setDragging(true);
  this.iconData_ = this.collectIconData_();
  frame.moveToDragSurface_();
  this.started_ = true;

  var toolbox = this.workspace_.getToolbox();
  if (toolbox && !this.workspace_.isDeleteArea(e)) {
    toolbox.addStyle('dragStartInWorkspace');
  }
};

/**
 * The icons on every visible stack the frame owns, and where they are.
 * @return {!Array.<!Object>} Icons and their locations.
 * @private
 */
Blockly.FrameDragger.prototype.collectIconData_ = function() {
  var out = [];
  var members = this.draggingFrame_.getMembers_();
  for (var i = 0; i < members.length; i++) {
    if (members[i].frameHidden_) {
      continue;
    }
    var descendants = members[i].getDescendants(false);
    for (var j = 0; j < descendants.length; j++) {
      var icons = descendants[j].getIcons();
      for (var k = 0; k < icons.length; k++) {
        out.push({location: icons[k].getIconLocation(), icon: icons[k]});
      }
    }
  }
  return out;
};

/**
 * Move every icon by an offset from where it started.
 * @param {!goog.math.Coordinate} dxy The offset, in workspace units.
 * @private
 */
Blockly.FrameDragger.prototype.dragIcons_ = function(dxy) {
  for (var i = 0; i < this.iconData_.length; i++) {
    var data = this.iconData_[i];
    data.icon.setIconLocation(goog.math.Coordinate.sum(data.location, dxy));
  }
};

/**
 * Execute a step of frame dragging, based on the given event.  Update the
 * display accordingly.
 * @param {!Event} e The most recent move event.
 * @param {!goog.math.Coordinate} currentDragDeltaXY How far the pointer has
 *     moved from the position at the start of the drag, in pixel units.
 * @return {boolean} True if the pointer is outside of the workspace.
 * @package
 */
Blockly.FrameDragger.prototype.dragFrame = function(e, currentDragDeltaXY) {
  if (!this.started_) {
    return false;
  }
  this.delta_ = this.pixelsToWorkspaceUnits_(
      this.adjustDelta_(currentDragDeltaXY));
  this.draggingFrame_.moveDuringDrag(this.delta_);
  this.dragIcons_(this.delta_);

  var palette = this.paletteUnderPointer_(e);
  if (palette !== this.palette_) {
    this.markPalette_(this.palette_, false);
    if (palette) {
      this.markPalette_(palette, true);
    }
    this.palette_ = palette;
  }
  this.wouldDeleteFrame_ = !!palette || !!this.workspace_.isDeleteArea(e);

  // A palette is part of the editor: over one the drag has not left it.
  var isOutside = !palette && Blockly.utils.isDom(e.target) && this.rootDiv ?
      !this.rootDiv.contains(e.target) : false;
  if (isOutside !== this.wasOutside_) {
    this.fireDragOutsideEvent_(isOutside);
    this.wasOutside_ = isOutside;
  }
  return isOutside;
};

/**
 * How far the pointer has moved, less whatever the workspace scrolled under
 * the frame while it was held.
 * @param {!goog.math.Coordinate} currentDragDeltaXY The gesture's own figure,
 *     measured from where the button went down, in pixel units.
 * @return {!goog.math.Coordinate} The same, less the scroll.
 * @private
 */
Blockly.FrameDragger.prototype.adjustDelta_ = function(currentDragDeltaXY) {
  if (!this.dragDeltaOffset_) {
    return currentDragDeltaXY;
  }
  return new goog.math.Coordinate(
      currentDragDeltaXY.x - this.dragDeltaOffset_.x,
      currentDragDeltaXY.y - this.dragDeltaOffset_.y);
};

/**
 * The workspace scrolled under the frame while it was held (wheel scrolling).
 *
 * The drag surface moves with the canvas, so on its own the frame and its
 * stacks would ride off with the scroll and leave the pointer.  Counting the
 * scroll as travel the other way keeps them where the pointer is, the same way
 * BlockDragger.scrolledBy does for a stack -- so the drop, the icons and the
 * undo step all agree on where the frame now is.
 * @param {number} dx How far the workspace scrolled horizontally, in pixels.
 * @param {number} dy How far the workspace scrolled vertically, in pixels.
 * @param {!Event} e The most recent pointer event of the drag.
 * @param {!goog.math.Coordinate} currentDragDeltaXY The gesture's own figure.
 * @package
 */
Blockly.FrameDragger.prototype.scrolledBy = function(dx, dy, e,
    currentDragDeltaXY) {
  if ((!dx && !dy) || !this.started_ || !this.draggingFrame_ ||
      !this.draggingFrame_.workspace) {
    return;
  }
  var offset = this.dragDeltaOffset_ || new goog.math.Coordinate(0, 0);
  this.dragDeltaOffset_ = new goog.math.Coordinate(offset.x + dx, offset.y + dy);
  this.dragFrame(e, currentDragDeltaXY);
};

/**
 * Finish a frame drag and put the frame back on the workspace.
 * @param {!Event} e The mouseup/touchend event.
 * @param {!goog.math.Coordinate} currentDragDeltaXY How far the pointer has
 *     moved from the position at the start of the drag, in pixel units.
 * @package
 */
Blockly.FrameDragger.prototype.endFrameDrag = function(e, currentDragDeltaXY) {
  if (!this.started_) {
    return;
  }
  this.started_ = false;
  this.dragFrame(e, currentDragDeltaXY);
  var frame = this.draggingFrame_;
  var ws = this.workspace_;
  var delta = this.delta_;
  var isOutside = this.wasOutside_;
  var wouldDelete = this.wouldDeleteFrame_ && !isOutside;

  // Everything back where it was before the drag, bubbles included, so that
  // the move below starts from the positions the undo stack knows about.
  frame.moveOffDragSurface_();
  this.dragIcons_(new goog.math.Coordinate(0, 0));
  frame.setDragging(false);
  this.fireEndDragEvent_(isOutside);

  // Dropped outside the editor, the drag is abandoned and the frame stays
  // where it was: nothing was moved, so there is nothing to undo either.
  if (wouldDelete) {
    frame.dispose(false);
  } else if (!isOutside && (delta.x || delta.y)) {
    frame.moveBy(delta.x, delta.y);
  }

  ws.setResizesEnabled(true);
  Blockly.Events.setGroup(false);

  var toolbox = ws.getToolbox();
  if (toolbox) {
    toolbox.removeStyle('dragStartInWorkspace');
  }
  this.markPalette_(this.palette_, false);
  this.palette_ = null;
};

/**
 * The palette under the pointer, if letting go there should throw the frame
 * away.
 *
 * An editor can give its palette a workspace of its own -- a panel beside the
 * one being edited, or laid over its edge -- and blocks dragged onto it are
 * deleted there (BlockDragger carries them across).  A frame cannot be carried
 * into another workspace, so it is asked here instead, and goes the same way:
 * frame and stacks together, as one undo step.
 *
 * What is under the pointer is read front to back, skipping what is being
 * dragged: the frame's title sits right under the pointer the whole time, and
 * it belongs to the frame's own workspace, so the first thing found would
 * always be that.  After it, whichever workspace comes first is the one the
 * pointer is really over; only its palette body counts (isDeleteArea).
 * @param {!Event} e The most recent move event.
 * @return {Blockly.WorkspaceSvg} The palette's workspace, or null.
 * @private
 */
Blockly.FrameDragger.prototype.paletteUnderPointer_ = function(e) {
  var ws = this.workspace_;
  if (!ws.options || !ws.options.crossWorkspaceDrag || !document.elementsFromPoint ||
      typeof e.clientX !== 'number' || typeof e.clientY !== 'number') {
    return null;
  }
  var dragged = this.draggingFrame_.dragBundle_;
  var stack = document.elementsFromPoint(e.clientX, e.clientY);
  var db = Blockly.Workspace.WorkspaceDB_;
  for (var i = 0; i < stack.length; i++) {
    var el = stack[i];
    if (dragged && dragged.contains(el)) {
      continue;
    }
    for (var id in db) {
      var other = db[id];
      if (other.isFlyout || !other.options || !other.options.crossWorkspaceDrag ||
          !other.getInjectionDiv) {
        continue;
      }
      var div = other.getInjectionDiv();
      if (!div || !div.isConnected || (div !== el && !div.contains(el))) {
        continue;
      }
      if (other === ws || !other.getToolbox()) {
        return null;
      }
      if (other !== this.palette_) {
        other.recordCachedAreas();
      }
      return other.isDeleteArea(e) == Blockly.DELETE_AREA_TOOLBOX ? other : null;
    }
  }
  return null;
};

/**
 * Show, or stop showing, that letting go here deletes the frame: the palette
 * gets the same trash overlay and cursor a delete has everywhere else, and the
 * frame and its stacks fade.
 * @param {Blockly.WorkspaceSvg} palette The palette's workspace, if any.
 * @param {boolean} on Whether to show it.
 * @private
 */
Blockly.FrameDragger.prototype.markPalette_ = function(palette, on) {
  var bundle = this.draggingFrame_ && this.draggingFrame_.dragBundle_;
  if (bundle) {
    if (on) {
      Blockly.utils.addClass(bundle, 'blocklyFrameDeleting');
    } else {
      Blockly.utils.removeClass(bundle, 'blocklyFrameDeleting');
    }
  }
  var toolbox = palette && palette.getToolbox();
  if (!toolbox) {
    return;
  }
  if (on) {
    toolbox.addStyle('blocklyToolboxDelete');
    toolbox.addStyle('dragStartInWorkspace');
  } else {
    toolbox.removeStyle('blocklyToolboxDelete');
    toolbox.removeStyle('dragStartInWorkspace');
  }
};

/**
 * Fire an event when the dragged frame moves outside the workspace or back.
 * @param {boolean} isOutside True if the drag is going outside the visible area.
 * @private
 */
Blockly.FrameDragger.prototype.fireDragOutsideEvent_ = function(isOutside) {
  var event = new Blockly.Events.DragFrameOutside(this.draggingFrame_);
  event.isOutside = isOutside;
  Blockly.Events.fire(event);
};

/**
 * Fire an end drag event at the end of a frame drag.
 * @param {boolean} isOutside True if the drag ended outside the workspace.
 * @private
 */
Blockly.FrameDragger.prototype.fireEndDragEvent_ = function(isOutside) {
  if (Blockly.locked) {
    return;
  }
  Blockly.Events.fire(new Blockly.Events.EndFrameDrag(this.draggingFrame_, isOutside));
};

/**
 * Convert a coordinate object from pixels to workspace units, including a
 * correction for mutator workspaces.
 * This function does not consider differing origins.  It simply scales the
 * input's x and y values.
 * @param {!goog.math.Coordinate} pixelCoord A coordinate with x and y values
 *     in css pixel units.
 * @return {!goog.math.Coordinate} The input coordinate divided by the workspace
 *     scale.
 * @private
 */
Blockly.FrameDragger.prototype.pixelsToWorkspaceUnits_ = function(pixelCoord) {
  var result = new goog.math.Coordinate(pixelCoord.x / this.workspace_.scale,
      pixelCoord.y / this.workspace_.scale);
  if (this.workspace_.isMutator) {
    // If we're in a mutator, its scale is always 1, purely because of some
    // oddities in our rendering optimizations.  The actual scale is the same as
    // the scale on the parent workspace.
    // Fix that for dragging.
    var mainScale = this.workspace_.options.parentWorkspace.scale;
    result = result.scale(1 / mainScale);
  }
  return result;
};
