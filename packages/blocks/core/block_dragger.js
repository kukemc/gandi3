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

/**
 * @fileoverview Methods for dragging a block visually.
 * @author fenichel@google.com (Rachel Fenichel)
 */
'use strict';

goog.provide('Blockly.BlockDragger');

goog.require('Blockly.BlockAnimations');
goog.require('Blockly.Events.BlockMove');
goog.require('Blockly.Events.DragBlockOutside');
goog.require('Blockly.Events.EndBlockDrag');
goog.require('Blockly.InsertionMarkerManager');

goog.require('goog.math.Coordinate');
goog.require('goog.asserts');



/**
 * Class for a block dragger.  It moves blocks around the workspace when they
 * are being dragged by a mouse or touch.
 * @param {!Blockly.BlockSvg} block The block to drag.
 * @param {!Blockly.WorkspaceSvg} workspace The workspace to drag on.
 * @constructor
 */
Blockly.BlockDragger = function(block, workspace) {
  /**
   * The top block in the stack that is being dragged.
   * @type {!Blockly.BlockSvg}
   * @private
   */
  this.draggingBlock_ = block;

  /**
   * The workspace on which the block is being dragged.
   * @type {!Blockly.WorkspaceSvg}
   * @private
   */
  this.workspace_ = workspace;

  /**
   * The workspace the drag set out from.
   *
   * Which workspace owns a drag follows the pointer: whichever one is under it
   * takes the stack, and when the pointer is over none of them the stack
   * belongs here, where it came from.  Without somewhere to go back to, a drag
   * that crossed a palette on its way somewhere else stayed in that palette's
   * hands -- and a palette's flyout counts a very large area to its side as a
   * place to delete, so letting go anywhere past it threw the stack away.
   * @type {!Blockly.WorkspaceSvg}
   * @private
   */
  this.homeWorkspace_ = workspace;

  /**
   * Object that keeps track of connections on dragged blocks.
   * @type {!Blockly.InsertionMarkerManager}
   * @private
   */
  this.draggedConnectionManager_ = new Blockly.InsertionMarkerManager(
      this.draggingBlock_);

  /**
   * Which delete area the mouse pointer is over, if any.
   * One of {@link Blockly.DELETE_AREA_TRASH},
   * {@link Blockly.DELETE_AREA_TOOLBOX}, or {@link Blockly.DELETE_AREA_NONE}.
   * @type {?number}
   * @private
   */
  this.deleteArea_ = null;

  /**
   * Whether the block would be deleted if dropped immediately.
   * @type {boolean}
   * @private
   */
  this.wouldDeleteBlock_ = false;

  /**
   * Whether the currently dragged block is outside of the workspace. Keep
   * track so that we can fire events only when this changes.
   * @type {boolean}
   * @private
   */
  this.wasOutside_ = false;

  /**
   * The location of the top left corner of the dragging block at the beginning
   * of the drag in workspace coordinates.
   * @type {!goog.math.Coordinate}
   * @private
   */
  this.startXY_ = this.draggingBlock_.getRelativeToSurfaceXY();

  /**
   * The same, but kept: where the stack sat in the workspace it set out from.
   *
   * startXY_ is re-measured in the new workspace whenever the stack is carried
   * into one (see transferToWorkspace_), so it stops answering "where did this
   * come from" the moment a drag crosses a panel.  Putting a refused deletion
   * back needs the original.
   * @type {!goog.math.Coordinate}
   * @private
   */
  this.homeXY_ = this.startXY_;

  const frame = this.draggingBlock_.getSelfFrame();
  /**
   * The ID of the frame associated with the dragging block, if available.
   * @type {?string}
   * @private
   */
  this.startFrame_ = frame ? frame.id : undefined;

  /**
   * The frame of the block or its parent stack before dragging detached it.
   * Only the highlight uses this snapshot; the actual drop keeps its own rules.
   * @type {?Blockly.Frame}
   * @package
   */
  this.highlightSourceFrame_ = this.draggingBlock_.getTopFrame() || null;

  /** @type {?string} @package */
  this.highlightSourceDocument_ = workspace.documentId || null;

  /**
   * Other stacks moved along with this one by a multi-selection drag.
   * @type {!Array.<!Object>}
   * @package
   */
  this.highlightFollowers_ = [];

  /**
   * A list of all of the icons (comment, warning, and mutator) that are
   * on this block and its descendants.  Moving an icon moves the bubble that
   * extends from it if that bubble is open.
   * @type {Array.<!Object>}
   * @private
   */
  this.dragIconData_ = this.draggingBlock_.initIconData();
};

/** Whether a target frame is the one a stack originally came from. @package */
Blockly.BlockDragger.prototype.isSourceFrame_ = function(target, source) {
  if (!target || !source) {
    return false;
  }
  if (target === source) {
    return true;
  }
  // Two views of the same document can show the same frame.
  return !!(this.highlightSourceDocument_ && target.workspace &&
      target.workspace.documentId === this.highlightSourceDocument_ &&
      target.id === source.id);
};

/** In a mixed selection, does another stack bring a new member into the target? @package */
Blockly.BlockDragger.prototype.hasIncomingFollower_ = function(workspace, target) {
  var lead = this.draggingBlock_;
  if (!lead || !this.highlightFollowers_.length) {
    return false;
  }
  var at = lead.getRelativeToSurfaceXY();
  for (var i = 0; i < this.highlightFollowers_.length; i++) {
    var row = this.highlightFollowers_[i];
    var other = row.block;
    if (!other.workspace || other.workspace !== workspace ||
        this.isSourceFrame_(target, row.frame)) {
      continue;
    }
    var position = {x: at.x + row.dx, y: at.y + row.dy};
    var proxy = {
      frame_: other.frame_,
      width: other.width,
      height: other.height,
      getRemovableToFrame: other.getRemovableToFrame.bind(other),
      getRelativeToSurfaceXY: (function(pos) { return function() { return pos; }; })(position)
    };
    if (workspace.frameForDrop(proxy) === target) {
      return true;
    }
  }
  return false;
};

/**
 * Sever all links from this object.
 * @package
 */
Blockly.BlockDragger.prototype.dispose = function() {
  this.cancelExternal_('disposed');
  this.draggingBlock_ = null;
  this.workspace_ = null;
  this.startWorkspace_ = null;
  this.dragIconData_.length = 0;

  if (this.draggedConnectionManager_) {
    this.draggedConnectionManager_.dispose();
    this.draggedConnectionManager_ = null;
  }
};


/** Call an optional host hook without allowing it to strand a gesture. @private */
Blockly.BlockDragger.callExternal_ = function(target, name, args) {
  if (target && target[name]) {
    try { return target[name].apply(target, args); } catch (err) { console.error(err); }
  }
};

/** Complete an unaccepted/aborted token at most once. @private */
Blockly.BlockDragger.prototype.cancelExternal_ = function(reason) {
  if (!this.externalSettled_) {
    this.externalSettled_ = true;
    if (this.externalBegun_) {
      Blockly.BlockDragger.callExternal_(this.externalTarget_, 'cancel',
          [this.externalToken_, reason]);
    }
  }
};

/** Explicit cancellation never invokes drop, regardless of the last event. @package */
Blockly.BlockDragger.prototype.cancelBlockDrag = function(e, delta) {
  this.externalCancelled_ = true;
  this.endBlockDrag(e, delta);
};

/**
 * Start dragging a block.  This includes moving it to the drag surface.
 * @param {!Event} e The most recent move event.
 * @param {!goog.math.Coordinate} currentDragDeltaXY How far the pointer has
 *     moved from the position at mouse down, in pixel units.
 * @package
 */
Blockly.BlockDragger.prototype.startBlockDrag = function(e, currentDragDeltaXY) {
  // Whether a drag has left "the workspace" is decided by asking whether the
  // pointer is still inside this div.  Taking the first injectionDiv in the
  // document assumes there is only one workspace on the page; with more than
  // one, every drag in the second workspace is measured against the first and
  // so counts as outside from the moment it starts -- which ends with the drag
  // being undone.  Ask the workspace being dragged in for its own div.
  this.rootDiv = this.workspace_ && this.workspace_.getInjectionDiv ?
      this.workspace_.getInjectionDiv() :
      document.getElementsByClassName('injectionDiv')[0];
  if(Blockly.locked) return;
  if (!Blockly.Events.getGroup()) {
    Blockly.Events.setGroup(true);
  }

  this.workspace_.setResizesEnabled(false);
  this.workspace_.setDraggingBlock(true);
  Blockly.BlockAnimations.disconnectUiStop();

  // Optional external protocol. begin MUST capture an immutable source snapshot
  // synchronously: the live block is about to be unplugged. Its return value is
  // an opaque host-owned token, never mutated/frozen by core. Absent hooks retain
  // COPY behavior. Alt is latched for the whole gesture, even if begin refuses.
  var external = Blockly.ExternalBlockTarget;
  var startEvent = this.externalStartEvent_ || e;
  this.externalTarget_ = external && external.enabled && external.enabled() ? external : null;
  this.externalAlt_ = !!(this.externalTarget_ && startEvent.altKey);
  if (this.externalTarget_ && this.externalTarget_.begin) {
    try {
      this.externalToken_ = this.externalTarget_.begin(this.draggingBlock_, startEvent);
      this.externalBegun_ = true;
    } catch (err) {
      console.error(err);
      this.externalFailed_ = true;
    }
  }
  // 外部落点默认复制；记住原来的口，弹回时恢复连接而不删除源码积木。
  var homeConnection = this.draggingBlock_.outputConnection ||
      this.draggingBlock_.previousConnection;
  this.externalHomeConnection_ = homeConnection && homeConnection.targetConnection;
  if (this.draggingBlock_.getParent()) {
    // setParent(null) preserves surface XY; disconnect records that location
    // before rendering or the drag's translate. Match Move.currentLocation_'s
    // language-agnostic X, without inspecting or depending on the event queue.
    // This is evidence of one transient write, never permission to normalize
    // arbitrary host coordinates or infer whether original x/y keys existed.
    var detachedXY = this.draggingBlock_.getRelativeToSurfaceXY();
    this.externalDetachedCoordinate_ = Blockly.Events.isEnabled() ?
        new goog.math.Coordinate(this.workspace_.RTL ?
            this.workspace_.getWidth() - detachedXY.x : detachedXY.x,
            detachedXY.y) : undefined;
    this.draggingBlock_.unplug();
    var delta = this.pixelsToWorkspaceUnits_(currentDragDeltaXY);
    var newLoc = goog.math.Coordinate.sum(this.startXY_, delta);
    this.draggingBlock_.translate(newLoc.x, newLoc.y);
    Blockly.BlockAnimations.disconnectUiEffect(this.draggingBlock_);
  }
  this.draggingBlock_.setDragging(true);
  // For future consideration: we may be able to put moveToDragSurface inside
  // the block dragger, which would also let the block not track the block drag
  // surface.
  this.draggingBlock_.moveToDragSurface_(e);

  var toolbox = this.workspace_.getToolbox();
  if (toolbox) {
    var style = this.draggingBlock_.isDeletable() ? 'blocklyToolboxDelete' :
        'blocklyToolboxGrab';
    toolbox.addStyle(style);
    if (!this.workspace_.isDeleteArea(e)) {
      toolbox.addStyle('dragStartInWorkspace');
    }
    if (this.workspace_.options.nonStickyFlyout) {
      if (toolbox.getFlyout()) {
        toolbox.resetScrollToHideConditions();
        toolbox.getFlyout().setVisible(false);
      }
    }
  }
};


/**
 * How far the pointer has moved since the drag arrived in this workspace.
 * @param {!goog.math.Coordinate} currentDragDeltaXY The gesture's own figure,
 *     measured from where the button went down.
 * @return {!goog.math.Coordinate} The same, less whatever had been travelled
 *     before the stack got here.
 * @private
 */
Blockly.BlockDragger.prototype.adjustDelta_ = function(currentDragDeltaXY) {
  if (!this.dragDeltaOffset_) {
    return currentDragDeltaXY;
  }
  return new goog.math.Coordinate(
      currentDragDeltaXY.x - this.dragDeltaOffset_.x,
      currentDragDeltaXY.y - this.dragDeltaOffset_.y);
};

/**
 * The workspace scrolled under the stack while it was held (wheel scrolling).
 *
 * The drag surface moves with the canvas, so on its own the stack would ride
 * off with the scroll and leave the pointer.  Counting the scroll as travel the
 * other way keeps it where the pointer is, in the same place adjustDelta_
 * already discounts travel from before a workspace change -- so the drop, the
 * connection preview and the icons all agree on where the stack now is.
 * @param {number} dx How far the canvas moved right, in pixels.
 * @param {number} dy How far the canvas moved down, in pixels.
 * @param {!Event} e The most recent move event of the drag.
 * @param {!goog.math.Coordinate} currentDragDeltaXY The gesture's own figure.
 * @package
 */
Blockly.BlockDragger.prototype.scrolledBy = function(dx, dy, e,
    currentDragDeltaXY) {
  if ((!dx && !dy) || !this.draggingBlock_ || !this.draggingBlock_.workspace) {
    return;
  }
  var offset = this.dragDeltaOffset_ || new goog.math.Coordinate(0, 0);
  this.dragDeltaOffset_ = new goog.math.Coordinate(offset.x + dx, offset.y + dy);
  this.dragBlock(e, currentDragDeltaXY);
};

/**
 * Whether a drag may cross from one workspace into another.
 *
 * An editor that shows several workspaces at once -- one per sprite, say --
 * wants a stack dragged out of one to arrive in the next as the same stack:
 * carried without interruption, connecting to what is already there, with the
 * connection previewed the whole way.  A host asks for that by injecting with
 * `crossWorkspaceDrag: true`; everywhere else nothing changes.
 * @return {?Blockly.WorkspaceSvg} The workspace under the pointer, if the drag
 *     should move to it.
 * @private
 */
Blockly.BlockDragger.prototype.workspaceUnderPointer_ = function(e) {
  if (!this.workspace_ || !this.workspace_.options ||
      !this.workspace_.options.crossWorkspaceDrag) {
    return null;
  }
  var x = e.clientX;
  var y = e.clientY;
  if (typeof x !== 'number' || typeof y !== 'number') {
    return null;
  }
  var candidates = [];
  var db = Blockly.Workspace.WorkspaceDB_;
  for (var id in db) {
    var ws = db[id];
    if (ws.isFlyout || !ws.options || !ws.options.crossWorkspaceDrag ||
        !ws.getInjectionDiv) {
      continue;
    }
    var div = ws.getInjectionDiv();
    if (div && div.isConnected) {
      // The workspace being dragged in counts too: if it is the one on top
      // here, the drag has not left it.
      candidates.push({div: div, workspace: ws});
    }
  }
  if (!candidates.length) {
    return null;
  }

  /*
   * Whichever workspace is drawn on top is the one being dropped into.
   *
   * Panels overlap -- a floating workspace over a docked one is the whole
   * point of the layout -- and a box test cannot tell which of two overlapping
   * workspaces the pointer is really over.  Asked in that order they both say
   * yes, so a drag through the overlap flickered between them, transferring
   * back and forth every frame.  The browser already knows what is in front:
   * elementsFromPoint answers front to back, so the first workspace named is
   * the one the user can see under the pointer, and anything else in the way
   * (a toolbar, an overlay) is simply not a workspace and is passed over.
   */
  var stack = document.elementsFromPoint ?
      document.elementsFromPoint(x, y) : [];
  for (var i = 0; i < stack.length; i++) {
    for (var j = 0; j < candidates.length; j++) {
      var candidate = candidates[j];
      if (candidate.div === stack[i] || candidate.div.contains(stack[i])) {
        /*
         * The workspace the drag is already in is not somewhere to go.
         *
         * Two *different* workspaces showing the same thing are, though.  A
         * host may show one file in two panels, and dragging a stack from one
         * to the other is a plain move: the rebuilt stack keeps its id
         * (blockToDom is asked not to renumber), the copy left behind goes
         * silently because both are the same document, and what the host hears
         * is the stack arriving at a new place -- which is what it is.  Both
         * panels then show it there, because both are looking at the same
         * page.  Refusing it, as this once did, made a pair of windows on one
         * page the only place in the editor where a stack could not be
         * dragged.
         */
        return candidate.workspace;
      }
    }
  }
  return null;
};

/**
 * The workspace this drag belongs to right now.
 *
 * Whichever workspace is under the pointer owns the stack; over none of them it
 * belongs to the one the drag started in.  That second half is what makes
 * carrying a stack *across* a palette different from letting go on one: the
 * palette owns it only while the pointer is actually over the palette, so a
 * stack on its way to something else beyond it is never the palette's to
 * delete.
 * @param {!Event} e The most recent move event.
 * @return {Blockly.WorkspaceSvg} The workspace that should hold the drag, or
 *     null if there is no answer (nothing under the pointer and no home left).
 * @private
 */
Blockly.BlockDragger.prototype.ownerForPointer_ = function(e) {
  var under = this.workspaceUnderPointer_(e);
  if (under) {
    // 积木栏只负责删除，不接管从工作区拖来的积木（见 drag 里的 deleteArea_）。
    if (under.options.paletteMode && this.workspace_ &&
        !this.workspace_.options.paletteMode) {
      return this.workspace_;
    }
    return under;
  }
  var home = this.homeWorkspace_;
  // A panel can be closed mid-drag; there is then nowhere to go back to.
  if (home && home !== this.workspace_ && home.getInjectionDiv &&
      home.getInjectionDiv() && home.getInjectionDiv().isConnected) {
    return home;
  }
  return null;
};

/**
 * 收留被销毁的积木 SVG，好让这一串触摸还有落点。
 *
 * 触摸是隐式捕获的：整串事件只发给按下时的那个元素。跨工作区搬运时手指按的正是
 * 那块要被 dispose 的积木，它的 SVG 一离开文档，后面的 touchmove / touchend 就没
 * 地方送，浏览器把整串触摸掐断 —— 松手时 handleUp 收不到，手势收不了尾，积木卡在
 * 积木栏上删不掉；再按一下屏幕（哪儿都行）又能接着拖，因为那是新的一串。
 *
 * 全页只用一个回收站，而且**整串触摸期间只装不拆**。
 *
 * 一次拖动里 dragBlock 每来一帧都会问一次「指针底下是哪个工作区」，跨界那一下附近
 * 可能连着搬好几次，于是接连生出好几个待收留的节点。要是各管各地监听 touchend、
 * 各摘各的，先触发的那个会把自己摘掉 —— 而当前触摸的落点偏偏是后来那个，于是又断
 * 了。手慢时一次拖动通常只搬一次，看不出问题；手快、起点离积木栏又远时才容易连搬
 * 几次，正好对上「偶发，快而远时更容易」。
 *
 * 所以：节点只往里堆，等这一串触摸真正结束（touchend/touchcancel/mouseup）之后再
 * 一次性清空。
 * @param {!Element} svg 已经从画布上摘下来的积木 SVG。
 * @package
 */
Blockly.BlockDragger.keepTouchAlive_ = function(svg) {
  var bin = Blockly.BlockDragger.touchAliveBin_;
  if (!bin || !bin.parentNode) {
    bin = document.createElement('div');
    bin.setAttribute('aria-hidden', 'true');
    bin.style.cssText =
        'position:absolute;left:-9999px;top:0;width:0;height:0;' +
        'overflow:hidden;pointer-events:none';
    var holder = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    bin.appendChild(holder);
    document.body.appendChild(bin);
    Blockly.BlockDragger.touchAliveBin_ = bin;
  }
  bin.firstChild.appendChild(svg);

  // 这一串触摸的清理只安排一次，后面再搬多少次都共用它。
  if (Blockly.BlockDragger.touchAliveArmed_) {
    return;
  }
  Blockly.BlockDragger.touchAliveArmed_ = true;

  var cleanTimer;
  var clean = function() {
    clearTimeout(cleanTimer);
    Blockly.BlockDragger.touchAliveArmed_ = false;
    document.removeEventListener('touchend', armed, false);
    document.removeEventListener('touchcancel', armed, false);
    document.removeEventListener('mouseup', armed, false);
    var b = Blockly.BlockDragger.touchAliveBin_;
    if (b && b.parentNode) {
      b.parentNode.removeChild(b);
    }
    Blockly.BlockDragger.touchAliveBin_ = null;
  };
  /*
   * 走冒泡、再推迟一拍。
   *
   * 挂捕获阶段会抢在 Blockly 的处理器前面：节点当场没了，隐式捕获随之断掉，同一个
   * touchend 反而送不到 handleUp。冒泡是最后一棒，再 setTimeout 一次，等它自己排的
   * 延时任务也跑完。
   */
  var armed = function() {
    setTimeout(clean, 0);
  };
  document.addEventListener('touchend', armed, false);
  document.addEventListener('touchcancel', armed, false);
  document.addEventListener('mouseup', armed, false);
  // 兜底只清理已经结束的触摸。手指仍按着时拆掉落点，同样会丢掉后续的松手事件。
  cleanTimer = setTimeout(function expire() {
    if (Blockly.Touch.touchIdentifier_ != null) {
      cleanTimer = setTimeout(expire, 10000);
    } else {
      clean();
    }
  }, 10000);
};

/**
 * Move the stack being dragged into another workspace, mid-drag.
 *
 * The stack is rebuilt in the new workspace with the same ids, in the same
 * place on screen, and this dragger simply carries on with it: same gesture,
 * same drag, one stack.  Everything that makes a drag feel like a drag --
 * the insertion marker, the connection highlighting, the snap on release --
 * belongs to the workspace doing the dragging, which is why the drag has to
 * move rather than being copied across at the end.
 *
 * The delete and the create are both fired, so a host that keeps a model per
 * workspace hears exactly "it left here" and "it arrived there".
 * @param {!Blockly.WorkspaceSvg} newWorkspace The workspace to move into.
 * @param {!Event} e The move event that carried the pointer over it.
 * @param {!goog.math.Coordinate} currentDragDeltaXY How far the pointer has
 *     moved since the drag began, in pixels.
 * @private
 */
Blockly.BlockDragger.prototype.transferToWorkspace_ = function(newWorkspace, e,
    currentDragDeltaXY) {
  var block = this.draggingBlock_;
  var oldWorkspace = this.workspace_;
  if (this.externalAlt_ || !block || !newWorkspace || newWorkspace === oldWorkspace) {
    return false;
  }
  if (!block.getSvgRoot()) {
    return false;
  }
  /*
   * The stack arrives held the same way it was held on the way out: the
   * pointer keeps its grip on the same point of the block.
   *
   * Measuring the drawing instead would be simpler and is wrong twice over.
   * A block being dragged wears a drop shadow, so its bounding box is bigger
   * than the block; and the destination clips its canvas, so a stack halfway
   * across the boundary -- which is every stack at the moment it arrives --
   * measures as starting at the edge of the panel.  Either error shunts the
   * stack sideways, and the drag carries on with the blocks that far from the
   * pointer, too far from anything underneath to connect to it.
   *
   * Where the old stack is, on the other hand, is not in doubt: the dragger
   * put it there, at startXY_ plus however far the pointer has travelled.
   */
  var travelled = this.pixelsToWorkspaceUnits_(
      this.adjustDelta_(currentDragDeltaXY));
  var oldXY = goog.math.Coordinate.sum(this.startXY_, travelled);
  var pointerBefore = Blockly.utils.getMouseVectorPosition(e, oldWorkspace);
  /*
   * How far the pointer is from the corner of the stack, in workspace units:
   * the block-local point being held, which is the one thing that has to
   * survive the crossing.
   *
   * Not pixels.  A workspace unit is a length on the block itself, the same
   * whatever the panel is zoomed to, so this says which point of the block is
   * being held and stays true after the arrival redraws the stack at the
   * destination scale.  Carrying pixels across instead only agrees with that
   * while both panels share a zoom -- and they do not: the palette sits at
   * 0.675 and the workspace at whatever the user zoomed to.  A stack grabbed
   * by its right end and dragged into the palette was redrawn a third smaller
   * while the grip stayed the old number of pixels wide, leaving the block
   * hanging that far to the left of the pointer -- further out the further
   * right it had been grabbed.
   */
  var gripX = pointerBefore.x - oldXY.x;
  var gripY = pointerBefore.y - oldXY.y;

  /*
   * Is the arrival an undo step?
   *
   * Between two workspaces, no.  Building the stack here fires a create, and a
   * create on the undo stack undoes by deleting -- so a Ctrl+Z after a
   * crossing, or the automatic undo that ends a drag released outside any
   * workspace, would delete a stack the host has no record of ever creating,
   * and there is nothing on any undo stack that would bring it back.  A
   * crossing is one continuous drag, not a delete here and a create there, so
   * it leaves nothing to undo.
   *
   * Out of a palette, yes.  There the stack did not exist a moment ago, and
   * the one thing the user expects Ctrl+Z to do after dragging a block out of
   * the palette is take it away again.  The create fired when the palette made
   * the block went onto the palette's own undo stack, which is no use to
   * anybody: the palette holds no scripts, and the block is not there any
   * more.  So the arrival carries the undo step instead, and the departure
   * takes that orphan back off the palette's stack.
   *
   * Not Events.disable(): the event still has to be heard.  The host files the
   * arriving stack from it, and between two documents it is how the arrival is
   * known at all.  recordUndo keeps it firing while keeping it off the stack.
   */
  var fromPalette = !!this.cameFromFlyout_;
  var recordUndo = Blockly.Events.recordUndo;
  var newBlock;
  Blockly.Events.recordUndo = fromPalette && recordUndo;
  try {
    /*
     * The stack may already be there.
     *
     * Two workspaces can be showing the same page -- the same scripts open in
     * two windows -- and then the block being dragged is not arriving in the
     * destination, it has been sitting in it the whole time.  Rebuilding it
     * from XML would find its id taken and renumber, and the drag would end
     * with two of everything: the copy that was always there, plus a new one
     * under the pointer.  So when the destination already knows this id, that
     * block *is* the arrival, and all that happens is that it comes loose from
     * whatever it was attached to and follows the pointer from here.
     */
    newBlock = newWorkspace.getBlockById(block.id);
    if (newBlock) {
      if (newBlock.getParent()) {
        newBlock.unplug(true);
      }
    } else {
      var dom = Blockly.Xml.blockToDom(block, false);
      newBlock = Blockly.Xml.domToBlock(dom, newWorkspace);
    }
    if (newBlock) {
      var pointerAfter = Blockly.utils.getMouseVectorPosition(e, newWorkspace);
      var wantX = pointerAfter.x - gripX;
      var wantY = pointerAfter.y - gripY;
      var newXY = newBlock.getRelativeToSurfaceXY();
      newBlock.moveBy(wantX - newXY.x, wantY - newXY.y);
    }
  } finally {
    Blockly.Events.recordUndo = recordUndo;
  }
  if (!newBlock) {
    return false;
  }

  /*
   * Hand the gesture over before letting the old stack go.
   *
   * A block that is disposed of while it is the selected one cancels the
   * gesture dragging it (see BlockSvg.dispose), which would end the drag at
   * the very moment it crossed the boundary -- and the pointer, still down,
   * would start a fresh one.  So the gesture is pointed at the new stack, and
   * the new workspace owns it, before the old stack is disposed of.
   */
  var gesture = oldWorkspace.currentGesture_;
  if (gesture) {
    gesture.startWorkspace_ = newWorkspace;
    gesture.targetBlock_ = newBlock;
    gesture.startBlock_ = newBlock;
    // A gesture clears itself from the workspace that created it, so that has
    // to be the workspace holding it now: otherwise the drag ends by clearing
    // a workspace it left long ago, the destination keeps a finished gesture
    // for ever, and the next press there is swallowed cancelling it.
    gesture.creatorWorkspace_ = newWorkspace;
    newWorkspace.currentGesture_ = gesture;
    oldWorkspace.currentGesture_ = null;
  }
  newBlock.select();
  /*
   * The stack landed here, so this is the workspace the keyboard is talking
   * about: a Ctrl+Z straight after a drag out of the palette means "take that
   * block away again", and it has to reach the workspace holding it rather
   * than the palette that was touched last.
   */
  if (!newWorkspace.options.paletteMode) {
    Blockly.editWorkspace = newWorkspace;
  }

  /*
   * Two views of one document, or two documents?
   *
   * A host may show the same thing in more than one workspace -- one sprite's
   * scripts split across several files, say -- and set `documentId` on each to
   * say so.  Between two views of one document the stack is not going
   * anywhere: it is the same block, being looked at somewhere else, and the
   * host's own bookkeeping is what changes.  Announcing the old copy's
   * disposal would tell the host the block had been deleted, and it would
   * delete it for real, so between views the disposal is silent.  Between two
   * documents it is a genuine move, and both ends hear about it as before.
   */
  var sameDocument = !!oldWorkspace.documentId &&
      oldWorkspace.documentId === newWorkspace.documentId;

  this.draggedConnectionManager_.dispose();
  if (sameDocument) {
    Blockly.Events.disable();
  }
  // Between documents the departure is announced but, like the arrival, is not
  // an undo step: undoing it here would put back a stack that now lives
  // somewhere else, leaving two.
  var doomedSvg = block.getSvgRoot && block.getSvgRoot();
  // splitEventByTouches 的 e.target 是手指当前所在的元素；Touch.target 才是
  // 浏览器锁定的原始落点。字段销毁时会把文字/输入框从积木 SVG 单独摘掉，
  // 所以仅保留整块 SVG 仍会丢掉按在这些子节点上的 touchmove/touchend。
  var touchTarget = e.changedTouches && e.changedTouches[0] &&
      e.changedTouches[0].target;
  Blockly.Events.recordUndo = false;
  try {
    block.setDragging(false);
    block.moveOffDragSurface_(block.getRelativeToSurfaceXY());
    block.dispose(false);
  } finally {
    Blockly.Events.recordUndo = recordUndo;
    if (sameDocument) {
      Blockly.Events.enable();
    }
  }
  if (fromPalette) {
    Blockly.BlockDragger.dropOrphanCreate_(oldWorkspace, block.id);
  }
  /*
   * 手指还按在刚被销毁的这块积木上，把它的 SVG 收起来留作触摸的落点。
   * 为什么非留不可、以及为什么全页共用一个回收站，见 keepTouchAlive_。
   */
  if (doomedSvg && !doomedSvg.parentNode &&
      typeof document !== 'undefined' && document.body) {
    Blockly.BlockDragger.keepTouchAlive_(doomedSvg);
  }
  if (touchTarget && !touchTarget.isConnected &&
      typeof document !== 'undefined' && document.body) {
    Blockly.BlockDragger.keepTouchAlive_(touchTarget);
  }

  // The drag's marks on the workspace being left: without this the palette
  // keeps the delete cursor after every drag out of it, since the cleanup at
  // the end of the drag looks at whichever workspace the drag ended in.
  var oldToolbox = oldWorkspace.getToolbox();
  if (oldToolbox) {
    oldToolbox.removeStyle('blocklyToolboxDelete');
    oldToolbox.removeStyle('blocklyToolboxGrab');
    oldToolbox.removeStyle('dragStartInWorkspace');
  }
  oldWorkspace.setResizesEnabled(true);
  oldWorkspace.setDraggingBlock(false);

  // From here the dragger is dragging that block in that workspace, and the
  // gesture driving it never has to know.
  this.workspace_ = newWorkspace;
  this.startWorkspace_ = newWorkspace;
  this.draggingBlock_ = newBlock;
  this.draggedConnectionManager_ = new Blockly.InsertionMarkerManager(newBlock);
  this.dragIconData_ = newBlock.initIconData();
  this.rootDiv = newWorkspace.getInjectionDiv();
  this.deleteArea_ = null;
  this.wouldDeleteBlock_ = false;
  this.wasOutside_ = false;

  newWorkspace.setResizesEnabled(false);
  newWorkspace.setDraggingBlock(true);
  newBlock.setDragging(true);
  newBlock.moveToDragSurface_(e);

  // From here the drag is measured from this point, as though it had begun
  // here -- see adjustDelta_.
  this.dragDeltaOffset_ = new goog.math.Coordinate(
      currentDragDeltaXY.x, currentDragDeltaXY.y);
  this.startXY_ = newBlock.getRelativeToSurfaceXY();
  return true;
};

/**
 * Execute a step of block dragging, based on the given event.  Update the
 * display accordingly.
 * @param {!Event} e The most recent move event.
 * @param {!goog.math.Coordinate} currentDragDeltaXY How far the pointer has
 *     moved from the position at the start of the drag, in pixel units.
 * @package
 * @return {boolean} True if the event should be propagated, false if not.
 */
/**
 * Take a create event off a workspace's undo stack.
 *
 * A palette makes the block on its own workspace, and only then does the drag
 * carry it somewhere real.  That first create is left on the palette's undo
 * stack describing a block that is not there any more: undoing it does
 * nothing, redoing it would build a second copy, and it sits in front of
 * whatever was underneath it.  The block's history starts where it landed.
 *
 * @param {Blockly.Workspace} workspace The workspace to take it off.
 * @param {string} blockId The block the create was for.
 * @private
 */
Blockly.BlockDragger.dropOrphanCreate_ = function(workspace, blockId) {
  var stack = workspace && workspace.undoStack_;
  if (!stack) {
    return;
  }
  for (var i = stack.length - 1; i >= 0; i--) {
    var event = stack[i];
    if (event.type === Blockly.Events.CREATE && event.blockId === blockId) {
      stack.splice(i, 1);
      return;
    }
  }
};

Blockly.BlockDragger.prototype.dragBlock = function(e, currentDragDeltaXY) {
  // Crossing into another workspace hands the whole drag over to it, and
  // leaving every workspace hands it back to the one it came from; see
  // ownerForPointer_ and transferToWorkspace_.  Done first, so the rest of
  // this step is about wherever the stack now is.
  var external = this.externalTarget_ || Blockly.ExternalBlockTarget;
  var overExternal = false;
  if (!this.externalFailed_ && external && external.enabled && external.enabled() && external.hover) {
    try {
      overExternal = !!external.hover(this.draggingBlock_, e.clientX, e.clientY, this.externalToken_);
    } catch (err) {
      console.error(err);
      this.externalFailed_ = true;
    }
  }
  var into = this.externalAlt_ ? null :
      (overExternal ? this.homeWorkspace_ : this.ownerForPointer_(e));
  if (into && into !== this.workspace_) {
    this.transferToWorkspace_(into, e, currentDragDeltaXY);
  }
  currentDragDeltaXY = this.adjustDelta_(currentDragDeltaXY);
  var delta = this.pixelsToWorkspaceUnits_(currentDragDeltaXY);
  var newLoc = goog.math.Coordinate.sum(this.startXY_, delta);
  this.draggingBlock_.moveDuringDrag(newLoc);
  this.dragIcons_(delta);

  // Culling runs off scrolling and zooming, neither of which happens while a
  // block is dragged, so a dragged stack was never trimmed: picking up the top
  // of a 4000-block script left all 4000 in the document for the whole drag.
  // The stack has moved, so ask for a pass.
  if (this.workspace_.intersectionObserver) {
    this.workspace_.intersectionObserver.queueIntersectionCheck();
  }

  // Say, while the stack is still in the air, which frame is about to take
  // it.  A few frames tested against one point; nothing that scales with the
  // size of the workspace.
  if (this.workspace_.highlightFrameForBlock) {
    this.workspace_.highlightFrameForBlock(this.draggingBlock_, this);
  }

  // 让宿主知道指针现在在哪:落在注释里已有的那段积木上时它会亮一下,好让人看出松手
  // 是"换掉这一段"而不是"再添一段"。
  if (Blockly.CommentContent && Blockly.CommentContent.hover && e) {
    Blockly.CommentContent.hover(e.clientX, e.clientY);
  }

  this.deleteArea_ = this.workspace_.isDeleteArea(e);
  // 从工作区拖进另一个面板里的积木栏：积木栏只负责「删除」，不接管这次拖动，
  // 否则撤销记录会记到积木栏头上（拖入积木栏删除后 Ctrl+Z 恢复不了）。
  var underPalette = this.workspaceUnderPointer_(e);
  if (underPalette && underPalette.options.paletteMode &&
      !this.workspace_.options.paletteMode) {
    this.deleteArea_ = Blockly.DELETE_AREA_TOOLBOX;
  }
  /*
   * 「拖到编辑器外面了」要问的是「有没有落在**任何一个**工作区上」，不是
   * 「有没有离开我这一个 div」。
   *
   * 这个编辑器把积木栏和工作区做成了两个独立面板，各有各的 injectionDiv。从积木栏
   * 里拖一块积木到工作区，天生就跨了 div —— 只看 this.rootDiv 的话每一步都判成
   * 「在外面」，松手时 EndBlockDrag 带着 isOutside=true 发给宿主，宿主照约定把它
   * 删掉：拖出来的积木一松手就没了，而工作区内部拖动却好好的。这正是那个症状。
   *
   * 所以逐个问页面上的 injectionDiv：只要指针落在其中任何一个里面，这次拖动就还在
   * 编辑器里。真的拖到编辑器之外（丢进别的应用、丢到页面空白）才算 outside。
   */
  var isOutside = false;
  if (Blockly.utils.isDom(e.target)) {
    isOutside = true;
    var divs = document.getElementsByClassName('injectionDiv');
    for (var d = 0; d < divs.length; d++) {
      if (divs[d].contains(e.target)) {
        isOutside = false;
        break;
      }
    }
  }
  if (overExternal) {
    this.deleteArea_ = Blockly.DELETE_AREA_NONE;
    isOutside = true; // 不显示 Blockly 插入 marker，也不透传到遮住的工作区。
  }
  this.draggedConnectionManager_.update(delta, this.deleteArea_, isOutside);
  if (isOutside !== this.wasOutside_) {
    this.fireDragOutsideEvent_(isOutside);
    this.wasOutside_ = isOutside;
  }

  this.updateCursorDuringBlockDrag_(isOutside);
  return isOutside;
};

/**
 * Finish a block drag and put the block back on the workspace.
 * @param {!Event} e The mouseup/touchend event.
 * @param {!goog.math.Coordinate} currentDragDeltaXY How far the pointer has
 *     moved from the position at the start of the drag, in pixel units.
 * @param {?Function} checkDraggingBlockAndDraggedConnection Check that the data and
 *     connections of the drag blocks are up to date and available
 * @package
 */
Blockly.BlockDragger.prototype.endBlockDrag = function(e, currentDragDeltaXY, checkDraggingBlockAndDraggedConnection) {
  // drop only stages work when a token is used. Source restoration/delivery is
  // the commit barrier; afterRestore owns any later host transaction.
  var external = this.externalTarget_ || Blockly.ExternalBlockTarget;
  var externalRelease = !this.externalCancelled_ && e &&
      (e.type === 'mouseup' || e.type === 'touchend' || e.type === 'pointerup');
  var externalAccept = external && (externalRelease ? external.drop : external.hover);
  var accepted = false;
  if (!this.externalFailed_ && external && external.enabled && external.enabled() &&
      externalAccept && this.draggingBlock_ && e && !this.externalCancelled_) {
    try {
      accepted = !!externalAccept.call(external, this.draggingBlock_, e.clientX, e.clientY, this.externalToken_);
    } catch (err) {
      console.error(err);
      this.externalFailed_ = true;
    }
  }
  if (accepted || this.externalAlt_ || (this.externalCancelled_ && this.externalBegun_)) {
    Blockly.BlockDragger.callExternal_(external, 'clear', []);
    if (Blockly.CommentContent && Blockly.CommentContent.hover) Blockly.CommentContent.hover(-1, -1);
    if (this.workspace_ !== this.homeWorkspace_) {
      this.transferToWorkspace_(this.homeWorkspace_, e, currentDragDeltaXY);
    }
    var copied = this.draggingBlock_;
    var copiedWorkspace = this.workspace_;
    var fromFlyout = !!this.cameFromFlyout_;
    var reconnect = this.externalHomeConnection_;
    var restoreXY = this.homeXY_;
    copied.moveOffDragSurface_(restoreXY);
    copied.translate(restoreXY.x, restoreXY.y);
    copied.setMouseThroughStyle(false);
    copied.setDeleteStyle(false);
    copied.setDragging(false);
    copied.render(); // 跨工作区回家后同步连接数据库坐标，再接回原口。
    var connection = copied.outputConnection || copied.previousConnection;
    var restored = !reconnect;
    if (reconnect && reconnect.sourceBlock_ && reconnect.sourceBlock_.workspace === copiedWorkspace &&
        !reconnect.targetConnection && connection) {
      try {
        connection.connect(reconnect);
        restored = connection.targetConnection === reconnect;
      } catch (err) { console.error(err); }
    }
    this.dragIcons_(new goog.math.Coordinate(0, 0));
    copied.temporaryBatchElements = null;
    Blockly.BlockAnimations.disconnectUiStop();
    this.fireEndDragEvent_(false);
    copiedWorkspace.setResizesEnabled(true);
    copiedWorkspace.setDraggingBlock(false);
    if (copiedWorkspace.highlightFrameForBlock) copiedWorkspace.highlightFrameForBlock(null);
    var copiedToolbox = copiedWorkspace.getToolbox();
    if (copiedToolbox) {
      copiedToolbox.removeStyle('blocklyToolboxDelete');
      copiedToolbox.removeStyle('blocklyToolboxGrab');
      copiedToolbox.removeStyle('dragStartInWorkspace');
    }
    // Settle before disposing a flyout copy (dispose re-enters gesture.cancel).
    var notifyRestore = accepted && externalRelease && restored && !this.externalFailed_;
    var token = this.externalToken_;
    var begun = this.externalBegun_;
    this.externalSettled_ = true;
    var cancelReason = !restored ? 'restore-failed' : this.externalFailed_ ? 'hook-failed' :
        this.externalCancelled_ || !externalRelease ? 'cancelled' : 'not-accepted';
    if (fromFlyout) {
      var recordUndo = Blockly.Events.recordUndo;
      Blockly.Events.recordUndo = false;
      try { copied.dispose(false); } finally { Blockly.Events.recordUndo = recordUndo; }
      Blockly.BlockDragger.dropOrphanCreate_(copiedWorkspace, copied.id);
    }
    Blockly.Events.setGroup(false);
    if (begun) {
      // Cancellation also needs the capture until the VM has received reconnect.
      // restoreSource is optional, synchronous, and host-owned: core cannot
      // delete VM coordinate keys or infer their original presence from SVG XY.
      // It receives only the exact coordinate of our initial detached Move.
      var detachedCoordinate = this.externalDetachedCoordinate_;
      // The subscription outlives the dragger. The completed transaction owns
      // these captured values, not dispose(); no polling/microtask assumptions.
      Blockly.Events.afterPendingEvents(function(error) {
        var xy = !fromFlyout && copied.workspace && copied.getRelativeToSurfaceXY();
        var stillRestored = fromFlyout || (copied.workspace === copiedWorkspace &&
            (reconnect ? connection.targetConnection === reconnect :
                xy && xy.x === restoreXY.x && xy.y === restoreXY.y));
        if (error || !restored || !stillRestored) {
          Blockly.BlockDragger.callExternal_(external, 'cancel', [token,
              error ? 'event-delivery-failed' : 'restore-invalidated']);
          return;
        }
        if (!fromFlyout && external.restoreSource) {
          try {
            if (external.restoreSource(token, copied, detachedCoordinate) === false) {
              Blockly.BlockDragger.callExternal_(external, 'cancel', [token, 'source-restore-rejected']);
              return;
            }
          } catch (err) {
            console.error(err);
            Blockly.BlockDragger.callExternal_(external, 'cancel', [token, 'source-restore-failed']);
            return;
          }
        }
        if (notifyRestore) {
          Blockly.BlockDragger.callExternal_(external, 'afterRestore', [token, copied]);
        } else {
          Blockly.BlockDragger.callExternal_(external, 'cancel', [token, cancelReason]);
        }
      });
    }
    return;
  }
  this.cancelExternal_('not-accepted');
  Blockly.BlockDragger.callExternal_(external, 'clear', []);
  /*
   * 松手时落在一条注释上:把这段积木交给那条注释。
   *
   * 宿主(Gandi 3.0)拿它把积木嵌进注释里当示范代码 —— 一段讲解配一段能拖出来直接
   * 用的积木。宿主收下了就当这次拖动没发生过:积木弹回原处,注释里多一份拷贝。
   */
  if (Blockly.CommentContent && Blockly.CommentContent.hover) {
    // 拖动结束了,把那个高亮收掉(不管这次是不是落在注释上)。
    Blockly.CommentContent.hover(-1, -1);
  }
  if (Blockly.CommentContent && Blockly.CommentContent.acceptBlock &&
      this.draggingBlock_ && e) {
    var onComment = null;
    var stack = document.elementsFromPoint ?
        document.elementsFromPoint(e.clientX, e.clientY) : [];
    for (var i = 0; i < stack.length; i++) {
      var host = stack[i].closest && stack[i].closest('.scratchCommentForeignObject');
      if (host) {
        onComment = host;
        break;
      }
    }
    // 落点也给过去:松手落在注释里已有的那段积木上时,宿主用它来换掉那一段,而不是
    // 又在末尾添一段。
    if (onComment &&
        Blockly.CommentContent.acceptBlock(onComment, this.draggingBlock_,
            e.clientX, e.clientY)) {
      // 收下了:积木回原位,别真的挪过去。
      var commentBlock = this.draggingBlock_;
      var commentWorkspace = this.workspace_;
      commentBlock.moveOffDragSurface_(this.startXY_);
      commentBlock.setMouseThroughStyle(false);
      commentBlock.setDeleteStyle(false);
      commentBlock.setDragging(false);
      this.dragIcons_(new goog.math.Coordinate(0, 0));
      this.dragIconData_ = [];
      Blockly.BlockAnimations.disconnectUiStop();
      commentWorkspace.setDraggingBlock(false);
      if (commentWorkspace.highlightFrameForBlock) {
        commentWorkspace.highlightFrameForBlock(null);
      }
      var commentDragToolbox = commentWorkspace.getToolbox();
      if (commentDragToolbox) {
        commentDragToolbox.removeStyle('blocklyToolboxDelete');
        commentDragToolbox.removeStyle('blocklyToolboxGrab');
        commentDragToolbox.removeStyle('dragStartInWorkspace');
      }
      this.fireEndDragEvent_(false);
      commentWorkspace.setResizesEnabled(true);
      /*
       * 从积木栏拖出来的这一块,是这次拖动才在工作区里新建的,它没有「原处」。
       *
       * 注释收下的是一份拷贝,工作区那块照「弹回原处」处理的话,就会停在积木栏边上
       * 当初生成的位置 —— 注释里一份,工作区又多一份(GANDI-959)。和外部落点收下
       * 积木栏拷贝时一样:拖动状态收拾完之后,不记撤销地删掉它,再把那条创建事件
       * 从撤销栈上拿掉,免得撤销/重做又把它变出来。从工作区拖来的积木照旧弹回原处。
       */
      if (this.cameFromFlyout_) {
        commentBlock.temporaryBatchElements = null;
        var commentRecordUndo = Blockly.Events.recordUndo;
        Blockly.Events.recordUndo = false;
        try {
          commentBlock.dispose(false);
        } finally {
          Blockly.Events.recordUndo = commentRecordUndo;
        }
        Blockly.BlockDragger.dropOrphanCreate_(commentWorkspace, commentBlock.id);
      }
      Blockly.Events.setGroup(false);
      return;
    }
  }

  // Make sure internal state is fresh.  dragBlock adjusts the figure itself;
  // everything after it here works from the adjusted one.
  this.dragBlock(e, currentDragDeltaXY);
  currentDragDeltaXY = this.adjustDelta_(currentDragDeltaXY);
  let delta = this.pixelsToWorkspaceUnits_(currentDragDeltaXY);
  if (this.draggingBlock_ && this.draggingBlock_.temporaryBatchElements) {
    // Dealing with the hidden issue of dragging block style separately
    let setDragBlockCommentStyleBlock = this.draggingBlock_;
    do {
      if (setDragBlockCommentStyleBlock.comment) {
        setDragBlockCommentStyleBlock.comment.bubble_.bubbleGroup_.setAttribute(
            "style",
            "display: block"
        );
      }
      setDragBlockCommentStyleBlock =
        ((setDragBlockCommentStyleBlock.nextConnection || {}).targetConnection || {})
            .sourceBlock_;
    } while (setDragBlockCommentStyleBlock);

    const batchHeadBlocks = this.draggingBlock_.temporaryBatchElements[0]
        .filter((it) => it.id !== this.draggingBlock_.id);
    const batchedFrames = this.draggingBlock_.temporaryBatchElements[1];
    Blockly.utils.moveBatchedElements(delta, [batchHeadBlocks, batchedFrames]);
  }

  var isOutside = this.wasOutside_;
  this.fireEndDragEvent_(isOutside);
  this.draggingBlock_.setMouseThroughStyle(false);
  Blockly.BlockAnimations.disconnectUiStop();

  var newLoc = goog.math.Coordinate.sum(this.startXY_, delta);
  this.draggingBlock_.moveOffDragSurface_(newLoc);

  // Scratch-specific: note possible illegal definition deletion for rollback below.
  var isDeletingProcDef = this.wouldDeleteBlock_ &&
      (this.draggingBlock_.type == Blockly.PROCEDURES_DEFINITION_BLOCK_TYPE);
  var deletedProcBlock = null;
  if(isDeletingProcDef) {
    // maybeDeleteBlock_() will dispose the draggingBlock_, so we need to save it
    deletedProcBlock = this.draggingBlock_.childBlocks_[0];
  }
  /*
   * 删之前先抄一份，连 id 带出发位置。
   *
   * 「这个自制积木还有人在用，别删」这道拦截原来靠 `undo()` 回滚。可把定义拖到
   * 积木栏上松手 —— 那正是删积木的常规动作 —— 这一段是被**搬**进积木栏那个工作区
   * 再删掉的：原来那个工作区的撤销栈上只有几条 move，一条删除都没有，撤销多少次
   * 都变不回来。提示照样弹，定义照样没了，别的角色的调用块当场变成孤儿。
   */
  var procDefDom = isDeletingProcDef && this.draggingBlock_ ?
      Blockly.Xml.blockToDom(this.draggingBlock_) : null;
  var procDefXY = this.homeXY_;
  /*
   * Kept, because deleting it takes it away.
   *
   * Disposing of the dragged block ends the gesture, and the gesture ending
   * disposes this dragger and nulls draggingBlock_.  Everything below that has
   * to run whether or not the block was deleted reads the block through this
   * instead, so that the tidying up after a delete actually happens: closing
   * the event group, clearing the toolbox's drag styling, and putting a stack
   * dropped outside back where it came from.  The workspace goes with it: the
   * dragger's reference to that is cleared by the same disposal.
   */
  var dragged = this.draggingBlock_;
  var host = this.workspace_;
  if (host.highlightFrameForBlock) {
    host.highlightFrameForBlock(null);
  }
  var deleted = this.maybeDeleteBlock_();

  const draggingBlockId = dragged.id;
  if (!deleted) {
    // These are expensive and don't need to be done if we're deleting.
    this.draggingBlock_.moveConnections_(delta.x, delta.y);
    this.draggingBlock_.setDragging(false);

    // When multiple people collaborate on editing, the block fragment being dragged may have been modified
    // by others during the dragging process.
    // Must be called before the stack is filed in a frame.
    if(checkDraggingBlockAndDraggedConnection) {
      checkDraggingBlockAndDraggedConnection();
    }

    if (this.draggingBlock_.workspace) {
      // It is possible that the draggingBlock has been replaced due to the previous operation
      if (this.draggingBlock_.id === draggingBlockId) {
        this.fireMoveEvent_();
      }
      if (this.draggedConnectionManager_.wouldConnectBlock()) {
        // Applying connections also rerenders the relevant blocks.
        this.draggedConnectionManager_.applyConnections();
      } else {
        this.draggingBlock_.render();
      }
  
      this.draggingBlock_.scheduleSnapAndBump();
    }

    // File the stack in whichever frame it was dropped in -- or, if it was
    // connected into another stack, grow that stack's frame round it.  After
    // the move and the connection, so that undo takes it out of the frame
    // before it moves it back.
    var landed = this.draggingBlock_;
    if (landed.workspace && landed.workspace.updateFrameMembership) {
      landed.workspace.updateFrameMembership([landed]);
    }
  } else {
    // When multiple people collaborate on editing, the block fragment being dragged may have been modified
    // by others during the dragging process.
    if(checkDraggingBlockAndDraggedConnection) {
      checkDraggingBlockAndDraggedConnection();
    }
  }
  // The data of dragIconData must be reset after executing the fireMoveEvent.
  this.dragIconData_ = [];
  host.setResizesEnabled(true);
  host.setDraggingBlock(false);

  var toolbox = host.getToolbox();
  if (toolbox) {
    var style = dragged.isDeletable() ? 'blocklyToolboxDelete' :
        'blocklyToolboxGrab';
    toolbox.removeStyle(style);
    toolbox.removeStyle('dragStartInWorkspace');
  }
  Blockly.Events.setGroup(false);
  var ws = host;
  /*
   * 回滚要回到积木原来那个工作区。
   *
   * `host` 跟着指针走：把一个定义拖到积木栏上松手 —— 那正是删积木的常规动作 ——
   * host 就是积木栏那个工作区。在它身上 undo、扫调用块、刷积木栏，全都落在一个
   * 跟这块积木毫无关系的工作区上，于是「还有人在用，别删」的回滚一步也没发生：
   * 提示照样弹，定义照样没了，别的角色的调用块当场变成孤儿。
   *
   * 手势收尾时这个 dragger 会被销毁，所以跟 `dragged` 一样先抄下来。
   */
  var homeWs = this.homeWorkspace_ || host;
  /**
   * 拦下一次删除：把这一段定义放回它原来的工作区。
   *
   * 定义是在自己的工作区里被删掉的时候，撤销栈上正好有那一条，撤销是最干净的一步。
   * 被搬到积木栏上删的时候栈上没有，就照拖走之前抄的那份原样放回去 —— id 和位置都
   * 不变，所以代码页的归属、别的角色的调用，一样都不会动。那条多出来的删除事件留在
   * 积木栏那个工作区的撤销栈上，那个工作区不是任何人的视图，Ctrl+Z 够不着它。
   */
  var putProcDefBack = function() {
    if (homeWs === host) {
      homeWs.undo();
      return;
    }
    if (!procDefDom || homeWs.getBlockById(procDefDom.getAttribute('id'))) {
      return;
    }
    var was = Blockly.Events.recordUndo;
    Blockly.Events.recordUndo = false;
    try {
      var back = Blockly.Xml.domToBlock(procDefDom, homeWs);
      back.moveBy(procDefXY.x, procDefXY.y);
      back.scheduleSnapAndBump();
    } finally {
      Blockly.Events.recordUndo = was;
    }
  };


  // clear temporaryBatchElements
  dragged.temporaryBatchElements = null;

  if (isOutside) {
    // Reset a drag to the outside of scratch-blocks
    setTimeout(function() {
      ws.undo();
    });
    return;
  }

  var deletedBlock = dragged;
  var fireDeletionListeners = function(undoFunc) {
    if (deleted) {
      ws.fireDeletionListeners(deletedBlock, undoFunc);
    }
  };

  // Scratch-specific: roll back deletes that create call blocks with defines.
  // Have to wait for connections to be re-established, so put in setTimeout.
  // Only do this if we deleted a proc def.
  if (isDeletingProcDef && deletedProcBlock) {
    var deletedProcCode = deletedProcBlock.getProcCode();
    setTimeout(function() {
      var allBlocks = homeWs.getAllBlocks();
      for (var i = 0; i < allBlocks.length; i++) {
        var block = allBlocks[i];
        if (
          block.type == Blockly.PROCEDURES_CALL_BLOCK_TYPE
          ||
          block.type == Blockly.PROCEDURES_CALL_WITH_RETURN_BLOCK_TYPE
        ) {
          var procCode = block.getProcCode();
          // Check for call blocks with no associated define block.
          if (deletedProcCode === procCode && !Blockly.Procedures.getDefineBlock(procCode, homeWs)) {
            putProcDefBack();
            /*
             * 放回去之后跟右键删、按删除键走同一道闸（Procedures.canDeleteDefinition）：
             * 问一句要不要连调用一起删，答应了就把放回来的那块定义再删一次。只弹
             * 「先去把用到它的地方删干净」的话，同一个操作换条路结果就不一样。
             */
            var back = homeWs.getBlockById(deletedBlock.id);
            if (!back) {
              alert(Blockly.Msg.PROCEDURE_USED);
            } else if (Blockly.Procedures.canDeleteDefinition(back, function() {
              if (!back.workspace) {
                return;
              }
              Blockly.Events.setGroup(true);
              back.dispose(true, true);
              Blockly.Events.setGroup(false);
              homeWs.refreshToolboxSelection_();
            })) {
              // 闸放行了，可这个工作区里明明还有调用（全局积木，VM 那边还没记上）：
              // 不替用户拿主意，照老规矩说一句。
              alert(Blockly.Msg.PROCEDURE_USED);
            }
            return; // There can only be one define deletion at a time.
          }
        }
      }

      // 拖到垃圾桶删全局积木定义，跟右键删走同一条拦截（见 Blockly.Procedures）。
      if (deletedProcBlock.isGlobal_) {
        var users = Blockly.Procedures.globalProcedureUsers(deletedProcCode);
        if (users.length) {
          Blockly.Procedures.refuseGlobalDelete(deletedProcCode, users);
          putProcDefBack();
          return;
        }
      }

      if (deletedProcBlock.isGlobal_) {
        Blockly.Procedures.globalProcedureDeleted(deletedProcCode, homeWs);
      }

      // The proc deletion was valid, update the toolbox.
      homeWs.refreshToolboxSelection_();

      if (deleted) {
        homeWs.fireDeletionListeners(deletedBlock, function() {
          homeWs.undo();
          homeWs.refreshToolboxSelection_();
        });
      }
    });

    return;
  }

  setTimeout(function(){
    fireDeletionListeners();
  });
};

/**
 * Fire an event when the dragged blocks move outside or back into the blocks workspace
 * @param {?boolean} isOutside True if the drag is going outside the visible area.
 * @private
 */
Blockly.BlockDragger.prototype.fireDragOutsideEvent_ = function(isOutside) {
  var event = new Blockly.Events.DragBlockOutside(this.draggingBlock_);
  event.isOutside = isOutside;
  Blockly.Events.fire(event);
};

/**
 * Fire an end drag event at the end of a block drag.
 * @param {?boolean} isOutside True if the drag is going outside the visible area.
 * @private
 */
Blockly.BlockDragger.prototype.fireEndDragEvent_ = function(isOutside) {
  if(Blockly.locked) return;
  var event = new Blockly.Events.EndBlockDrag(this.draggingBlock_, isOutside);
  Blockly.Events.fire(event);
};

/**
 * Fire a move event at the end of a block drag.
 * @private
 */
Blockly.BlockDragger.prototype.fireMoveEvent_ = function() {
  var event = new Blockly.Events.BlockMove(this.draggingBlock_);
  event.oldCoordinate = this.startXY_;
  event.recordNew();
  Blockly.Events.fire(event);
  this.draggingBlock_.fireIconsMoveEvent(this.dragIconData_);
};

/**
 * Shut the trash can and, if necessary, delete the dragging block.
 * Should be called at the end of a block drag.
 * @return {boolean} whether the block was deleted.
 * @private
 */
Blockly.BlockDragger.prototype.maybeDeleteBlock_ = function() {
  var trashcan = this.workspace_.trashcan;

  if (this.wouldDeleteBlock_) {
    if (trashcan) {
      goog.Timer.callOnce(trashcan.close, 100, trashcan);
    }
    // Fire a move event, so we know where to go back to for an undo.
    this.fireMoveEvent_();
    /*
     * Held onto before it goes.
     *
     * Disposing of the block ends the gesture, and a gesture that ends disposes
     * this dragger -- which leaves draggingBlock_ null.  Reading the rest of
     * the batch back off it afterwards threw, and the throw took out everything
     * left in endBlockDrag with it: the event group was never closed and the
     * toolbox kept its drag styling.
     */
    var dragged = this.draggingBlock_;
    var batch = dragged.temporaryBatchElements;
    dragged.dispose(false, true);
    // delete all batch elements
    if (batch) {
      const batchHeadBlocks = batch[0].filter((it) => it.id !== dragged.id);
      batchHeadBlocks.forEach(bl => {
        bl.dispose(false, true);
      });
      batch[1].forEach((frame) => {
        frame.dispose();
      });
    }
  } else if (trashcan) {
    // Make sure the trash can is closed.
    trashcan.close();
  }
  return this.wouldDeleteBlock_;
};

/**
 * Update the cursor (and possibly the trash can lid) to reflect whether the
 * dragging block would be deleted if released immediately.
 * @param {boolean} isOutside True if the cursor is outside of the blocks workspace
 * @private
 */
Blockly.BlockDragger.prototype.updateCursorDuringBlockDrag_ = function(isOutside) {
  this.wouldDeleteBlock_ = this.draggedConnectionManager_.wouldDeleteBlock();
  var trashcan = this.workspace_.trashcan;
  if (this.wouldDeleteBlock_) {
    this.draggingBlock_.setDeleteStyle(true);
    if (this.deleteArea_ == Blockly.DELETE_AREA_TRASH && trashcan) {
      trashcan.setOpen_(true);
    }
  } else {
    this.draggingBlock_.setDeleteStyle(false);
    if (trashcan) {
      trashcan.setOpen_(false);
    }
  }

  if (isOutside) {
    // Let mouse events through to GUI
    this.draggingBlock_.setMouseThroughStyle(true);
  } else {
    this.draggingBlock_.setMouseThroughStyle(false);
  }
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
Blockly.BlockDragger.prototype.pixelsToWorkspaceUnits_ = function(pixelCoord) {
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

/**
 * Move all of the icons connected to this drag.
 * @param {!goog.math.Coordinate} dxy How far to move the icons from their
 *     original positions, in workspace units.
 * @private
 */
Blockly.BlockDragger.prototype.dragIcons_ = function(dxy) {
  // Moving icons moves their associated bubbles.
  for (var i = 0; i < this.dragIconData_.length; i++) {
    var data = this.dragIconData_[i];
    data.icon.setIconLocation(goog.math.Coordinate.sum(data.location, dxy));
  }
};
