/**
 * @license
 * Visual Blocks Editor
 *
 * Copyright 2014 Google Inc.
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
 * @fileoverview Object representing a workspace rendered as SVG.
 * @author fraser@google.com (Neil Fraser)
 */
'use strict';

goog.provide('Blockly.WorkspaceSvg');

// TODO(scr): Fix circular dependencies
//goog.require('Blockly.BlockSvg');
goog.require('Blockly.Colours');
goog.require('Blockly.ConnectionDB');
goog.require('Blockly.constants');
goog.require('Blockly.DataCategory');
goog.require('Blockly.DropDownDiv');
goog.require('Blockly.ColorSelector');
goog.require('Blockly.Events.BlockCreate');
goog.require('Blockly.Events.FrameCreate');
goog.require('Blockly.Gesture');
goog.require('Blockly.Grid');
goog.require('Blockly.Options');
goog.require('Blockly.scratchBlocksUtils');
goog.require('Blockly.ScrollbarPair');
goog.require('Blockly.Touch');
goog.require('Blockly.Trashcan');
//goog.require('Blockly.VerticalFlyout');
goog.require('Blockly.Workspace');
goog.require('Blockly.WorkspaceAudio');
goog.require('Blockly.WorkspaceComment');
goog.require('Blockly.WorkspaceCommentSvg');
goog.require('Blockly.WorkspaceCommentSvg.render');
goog.require('Blockly.WorkspaceDragSurfaceSvg');
goog.require('Blockly.Xml');
goog.require('Blockly.ZoomControls');
goog.require('Blockly.IntersectionObserver');
goog.require('Blockly.TextLayer');
goog.require('Blockly.Frame');
goog.require('Blockly.FrameDragger');

goog.require('goog.array');
goog.require('goog.dom');
goog.require('goog.math.Coordinate');
goog.require('goog.userAgent');
goog.require('goog.math.Rect');

/**
 * Split the block by column.
 * @typedef {Object} Col
 * @property {number} x - The horizontal value of the current column.
 * @property {number} count - A count.
 * @property {Array<Blockly.Block>} blocks - Blocks in the current column.
 */

/**
 * Class for a workspace.  This is an onscreen area with optional trashcan,
 * scrollbars, bubbles, and dragging.
 * @param {!Blockly.Options} options Dictionary of options.
 * @param {Blockly.BlockDragSurfaceSvg=} opt_blockDragSurface Drag surface for
 *     blocks.
 * @param {Blockly.WorkspaceDragSurfaceSvg=} opt_wsDragSurface Drag surface for
 *     the workspace.
 * @extends {Blockly.Workspace}
 * @constructor
 */
Blockly.WorkspaceSvg = function(options, opt_blockDragSurface, opt_wsDragSurface) {
  Blockly.WorkspaceSvg.superClass_.constructor.call(this, options);
  this.getMetrics =
      options.getMetrics || Blockly.WorkspaceSvg.getTopLevelWorkspaceMetrics_;
  this.setMetrics =
      options.setMetrics || Blockly.WorkspaceSvg.setTopLevelWorkspaceMetrics_;

  Blockly.ConnectionDB.init(this);

  if (opt_blockDragSurface) {
    this.blockDragSurface_ = opt_blockDragSurface;
  }

  if (opt_wsDragSurface) {
    this.workspaceDragSurface_ = opt_wsDragSurface;
  }

  this.useWorkspaceDragSurface_ =
      this.workspaceDragSurface_ && Blockly.utils.is3dSupported();

  /**
   * List of currently highlighted blocks.  Block highlighting is often used to
   * visually mark blocks currently being executed.
   * @type !Array.<!Blockly.BlockSvg>
   * @private
   */
  this.highlightedBlocks_ = [];

  /**
   * Object in charge of loading, storing, and playing audio for a workspace.
   * @type {Blockly.WorkspaceAudio}
   * @private
   */
  this.audioManager_ = new Blockly.WorkspaceAudio(options.parentWorkspace);

  /**
   * This workspace's grid object or null.
   * @type {Blockly.Grid}
   * @private
   */
  this.grid_ = this.options.gridPattern ?
      new Blockly.Grid(options.gridPattern, options.gridOptions) : null;

  // Each workspace gets its own, rather than sharing the prototype's.  With
  // one workspace on the page the difference never shows; with two, the second
  // one's constructor registers the stock Variables and My Blocks generators
  // into the same object the first one is using, and whatever the first had
  // registered is gone.
  this.flyoutButtonCallbacks_ = {};
  this.toolboxCategoryCallbacks_ = {};

  this.registerToolboxCategoryCallback(Blockly.VARIABLE_CATEGORY_NAME,
      Blockly.DataCategory.variables);
  this.registerToolboxCategoryCallback(Blockly.LIST_CATEGORY_NAME,
      Blockly.DataCategory.lists);
  this.registerToolboxCategoryCallback(Blockly.PROCEDURE_CATEGORY_NAME,
      Blockly.Procedures.flyoutCategory);
};
goog.inherits(Blockly.WorkspaceSvg, Blockly.Workspace);

/**
 * A wrapper function called when a resize event occurs.
 * You can pass the result to `unbindEvent_`.
 * @type {Array.<!Array>}
 */
Blockly.WorkspaceSvg.prototype.resizeHandlerWrapper_ = null;

/**
 * document 上那条 mousedown（判断工作区有没有焦点）的绑定，交给 unbindEvent_ 摘。
 *
 * 原来不摘：document 活多久它就活多久，攥着这个工作区、它整棵 SVG 和标签层那张
 * 一千多乘一千多的画布。编辑器每换一个角色、每淘汰一个停放的工作区都 dispose 一个，
 * 一个都放不掉 —— 切几轮角色，GPU 进程就涨几百 MB。
 * @type {Array.<!Array>}
 * @private
 */
Blockly.WorkspaceSvg.prototype.documentMouseDownWrapper_ = null;

/**
 * The render status of an SVG workspace.
 * Returns `false` for headless workspaces and true for instances of
 * `Blockly.WorkspaceSvg`.
 * @type {boolean}
 */
Blockly.WorkspaceSvg.prototype.rendered = true;

/**
 * Whether the frame is currently being resized on the workspace.
 * @type {boolean}
 */
Blockly.WorkspaceSvg.prototype.resizingFrame = false;

/**
 * Represents whether the workspace is currently in focus or not.
 * @type {boolean}
 */
Blockly.WorkspaceSvg.prototype.isWorkspaceFocused = false;

/**
 * Whether the workspace is visible.  False if the workspace has been hidden
 * by calling `setVisible(false)`.
 * @type {boolean}
 * @private
 */
Blockly.WorkspaceSvg.prototype.isVisible_ = true;

/**
 * Is this workspace the surface for a flyout?
 * @type {boolean}
 */
Blockly.WorkspaceSvg.prototype.isFlyout = false;

/**
 * Is this workspace the surface for a mutator?
 * @type {boolean}
 * @package
 */
Blockly.WorkspaceSvg.prototype.isMutator = false;

/**
 * Whether this workspace has resizes enabled.
 * Disable during batch operations for a performance improvement.
 * @type {boolean}
 * @private
 */
Blockly.WorkspaceSvg.prototype.resizesEnabled_ = true;

/**
 * Whether this workspace has toolbox/flyout refreshes enabled.
 * Disable during batch operations for a performance improvement.
 * @type {boolean}
 * @private
 */
Blockly.WorkspaceSvg.prototype.toolboxRefreshEnabled_ = true;

/**
 * Current horizontal scrolling offset in pixel units.
 * @type {number}
 */
Blockly.WorkspaceSvg.prototype.scrollX = 0;

/**
 * Current vertical scrolling offset in pixel units.
 * @type {number}
 */
Blockly.WorkspaceSvg.prototype.scrollY = 0;

/**
 * Horizontal scroll value when scrolling started in pixel units.
 * @type {number}
 */
Blockly.WorkspaceSvg.prototype.startScrollX = 0;

/**
 * Vertical scroll value when scrolling started in pixel units.
 * @type {number}
 */
Blockly.WorkspaceSvg.prototype.startScrollY = 0;

/**
 * Distance from mouse to object being dragged.
 * @type {goog.math.Coordinate}
 * @private
 */
Blockly.WorkspaceSvg.prototype.dragDeltaXY_ = null;

/**
 * Current scale.
 * @type {number}
 */
Blockly.WorkspaceSvg.prototype.scale = 1;

/**
 * The workspace's trashcan (if any).
 * @type {Blockly.Trashcan}
 */
Blockly.WorkspaceSvg.prototype.trashcan = null;

/**
 * This workspace's scrollbars, if they exist.
 * @type {Blockly.ScrollbarPair}
 */
Blockly.WorkspaceSvg.prototype.scrollbar = null;

/**
 * The current gesture in progress on this workspace, if any.
 * @type {Blockly.Gesture}
 * @private
 */
Blockly.WorkspaceSvg.prototype.currentGesture_ = null;

/**
 * This workspace's surface for dragging blocks, if it exists.
 * @type {Blockly.BlockDragSurfaceSvg}
 * @private
 */
Blockly.WorkspaceSvg.prototype.blockDragSurface_ = null;

/**
 * This workspace's drag surface, if it exists.
 * @type {Blockly.WorkspaceDragSurfaceSvg}
 * @private
 */
Blockly.WorkspaceSvg.prototype.workspaceDragSurface_ = null;

/**
  * Whether to move workspace to the drag surface when it is dragged.
  * True if it should move, false if it should be translated directly.
  * @type {boolean}
  * @private
  */
Blockly.WorkspaceSvg.prototype.useWorkspaceDragSurface_ = false;

/**
 * Whether the drag surface is actively in use. When true, calls to
 * translate will translate the drag surface instead of the translating the
 * workspace directly.
 * This is set to true in setupDragSurface and to false in resetDragSurface.
 * @type {boolean}
 * @private
 */
Blockly.WorkspaceSvg.prototype.isDragSurfaceActive_ = false;

/**
 * The first parent div with 'injectionDiv' in the name, or null if not set.
 * Access this with getInjectionDiv.
 * @type {!Element}
 * @private
 */
Blockly.WorkspaceSvg.prototype.injectionDiv_ = null;

/**
 * Last known position of the page scroll.
 * This is used to determine whether we have recalculated screen coordinate
 * stuff since the page scrolled.
 * @type {!goog.math.Coordinate}
 * @private
 */
Blockly.WorkspaceSvg.prototype.lastRecordedPageScroll_ = null;

/**
 * Map from function names to callbacks, for deciding what to do when a button
 * is clicked.
 * @type {!Object.<string, function(!Blockly.FlyoutButton)>}
 * @private
 */
Blockly.WorkspaceSvg.prototype.flyoutButtonCallbacks_ = {};

/**
 * Map from function names to callbacks, for deciding what to do when a custom
 * toolbox category is opened.
 * @type {!Object.<string, function(!Blockly.Workspace):!Array.<!Element>>}
 * @private
 */
Blockly.WorkspaceSvg.prototype.toolboxCategoryCallbacks_ = {};

/**
 * Inverted screen CTM, for use in mouseToSvg.
 * @type {SVGMatrix}
 * @private
 */
Blockly.WorkspaceSvg.prototype.inverseScreenCTM_ = null;

/**
 * Inverted screen CTM is dirty.
 * @type {Boolean}
 * @private
 */
Blockly.WorkspaceSvg.prototype.inverseScreenCTMDirty_ = true;

/**
 * Whether the frame should be created on the next click.
 * @type {Boolean}
 * @private
 */
Blockly.WorkspaceSvg.prototype.waitingCreateFrame = false;

/**
 * Getter for the inverted screen CTM.
 * @return {SVGMatrix} The matrix to use in mouseToSvg
 */
Blockly.WorkspaceSvg.prototype.getInverseScreenCTM = function() {

  // Defer getting the screen CTM until we actually need it, this should
  // avoid forced reflows from any calls to updateInverseScreenCTM.
  if (this.inverseScreenCTMDirty_) {
    var ctm = this.getParentSvg().getScreenCTM();
    if (ctm) {
      this.inverseScreenCTM_ = ctm.inverse();
      this.inverseScreenCTMDirty_ = false;
    }
  }

  return this.inverseScreenCTM_;
};

/**
 * Getter for isVisible
 * @return {boolean} Whether the workspace is visible.  False if the workspace has been hidden
 * by calling `setVisible(false)`.
 */
Blockly.WorkspaceSvg.prototype.isVisible = function() {
  return this.isVisible_;
};

/**
 * Mark the inverse screen CTM as dirty.
 */
Blockly.WorkspaceSvg.prototype.updateInverseScreenCTM = function() {
  this.inverseScreenCTMDirty_ = true;
};

/**
 * Return the absolute coordinates of the top-left corner of this element,
 * scales that after canvas SVG element, if it's a descendant.
 * The origin (0,0) is the top-left corner of the Blockly SVG.
 * @param {!Element} element Element to find the coordinates of.
 * @return {!goog.math.Coordinate} Object with .x and .y properties.
 * @private
 */
Blockly.WorkspaceSvg.prototype.getSvgXY = function(element) {
  var x = 0;
  var y = 0;
  var scale = 1;
  if (goog.dom.contains(this.getCanvas(), element) ||
      goog.dom.contains(this.getBubbleCanvas(), element)) {
    // Before the SVG canvas, scale the coordinates.
    scale = this.scale;
  }
  do {
    // Loop through this block and every parent.
    var xy = Blockly.utils.getRelativeXY(element);
    if (element == this.getCanvas() ||
        element == this.getBubbleCanvas()) {
      // After the SVG canvas, don't scale the coordinates.
      scale = 1;
    }
    x += xy.x * scale;
    y += xy.y * scale;
    element = element.parentNode;
  } while (element && element != this.getParentSvg());
  return new goog.math.Coordinate(x, y);
};

/**
 * Return the position of the workspace origin relative to the injection div
 * origin in pixels.
 * The workspace origin is where a block would render at position (0, 0).
 * It is not the upper left corner of the workspace SVG.
 * @return {!goog.math.Coordinate} Offset in pixels.
 * @package
 */
Blockly.WorkspaceSvg.prototype.getOriginOffsetInPixels = function() {
  // Walking the ancestors adding up transforms misses anything placed by CSS
  // layout rather than by a transform -- which is how the flyout ends up
  // below a toolbox header, for one.  The origin then reads high by the
  // height of whatever was missed, and a block dragged out of the flyout
  // appears that far above the pointer.
  //
  // The screen CTM is where canvas (0, 0) actually lands, whatever put it
  // there, so ask for that and fall back to the walk if it is unavailable.
  var canvas = this.svgBlockCanvas_;
  var div = this.getInjectionDiv && this.getInjectionDiv();
  if (canvas && div && canvas.getScreenCTM) {
    var ctm = canvas.getScreenCTM();
    if (ctm) {
      var box = div.getBoundingClientRect();
      return new goog.math.Coordinate(ctm.e - box.left, ctm.f - box.top);
    }
  }
  return Blockly.utils.getInjectionDivXY_(canvas);
};

/**
 * Return the injection div that is a parent of this workspace.
 * Walks the DOM the first time it's called, then returns a cached value.
 * @return {!Element} The first parent div with 'injectionDiv' in the name.
 * @package
 */
Blockly.WorkspaceSvg.prototype.getInjectionDiv = function() {
  // NB: it would be better to pass this in at createDom, but is more likely to
  // break existing uses of Blockly.
  if (!this.injectionDiv_) {
    var element = this.svgGroup_;
    while (element) {
      var classes = element.getAttribute('class') || '';
      if ((' ' + classes + ' ').indexOf(' injectionDiv ') != -1) {
        this.injectionDiv_ = element;
        break;
      }
      element = element.parentNode;
    }
  }
  return this.injectionDiv_;
};

/**
 * Save resize handler data so we can delete it later in dispose.
 * @param {!Array.<!Array>} handler Data that can be passed to unbindEvent_.
 */
Blockly.WorkspaceSvg.prototype.setResizeHandlerWrapper = function(handler) {
  this.resizeHandlerWrapper_ = handler;
};

/**
 * Create the workspace DOM elements.
 * @param {string=} opt_backgroundClass Either 'blocklyMainBackground' or
 *     'blocklyMutatorBackground'.
 * @return {!Element} The workspace's SVG group.
 */
Blockly.WorkspaceSvg.prototype.createDom = function(opt_backgroundClass) {
  /**
   * <g class="blocklyWorkspace">
   *   <rect class="blocklyMainBackground" height="100%" width="100%"></rect>
   *   [Trashcan and/or flyout may go here]
   *   <g class="blocklyBlockCanvas"></g>
   *   <g class="blocklyBubbleCanvas"></g>
   * </g>
   * @type {SVGElement}
   */
  this.svgGroup_ = Blockly.utils.createSvgElement('g',
      {'class': 'blocklyWorkspace'}, null);

  // Note that a <g> alone does not receive mouse events--it must have a
  // valid target inside it.  If no background class is specified, as in the
  // flyout, the workspace will not receive mouse events.
  if (opt_backgroundClass) {
    /** @type {SVGElement} */
    this.svgBackground_ = Blockly.utils.createSvgElement('rect',
        {'height': '100%', 'width': '100%', 'class': opt_backgroundClass},
        this.svgGroup_);
    if (opt_backgroundClass == 'blocklyMainBackground' && this.grid_) {
      this.svgBackground_.style.fill =
          'url(#' + this.grid_.getPatternId() + ')';
    }
  }
  /** @type {SVGElement} */
  this.svgBlockCanvas_ = Blockly.utils.createSvgElement('g',
      {'class': 'blocklyBlockCanvas'}, this.svgGroup_, this);
  this.updateFrameScale_();
  /** @type {SVGElement} */
  this.svgBubbleCanvas_ = Blockly.utils.createSvgElement('g',
      {'class': 'blocklyBubbleCanvas'}, this.svgGroup_, this);
  var bottom = Blockly.Scrollbar.scrollbarThickness;
  if (this.options.hasTrashcan) {
    bottom = this.addTrashcan_(bottom);
  }
  if (this.options.zoomOptions && this.options.zoomOptions.controls) {
    this.addZoomControls_(bottom);
  }

  if (!this.isFlyout) {
    Blockly.bindEvent_(this.svgGroup_, 'mouseenter', this,
        this.onMouseEnter_);
    Blockly.bindEvent_(this.svgGroup_, 'mouseleave', this,
        this.onMouseLeave_);
    // 挂在 document 上，工作区没了它还在：dispose 时要摘，见 documentMouseDownWrapper_。
    this.documentMouseDownWrapper_ = Blockly.bindEvent_(document, 'mousedown',
        this, this.onDocumentMouseDown_);
    Blockly.bindEventWithChecks_(this.svgGroup_, 'mousedown', this,
        this.onMouseDown_);
    if (this.options.zoomOptions && this.options.zoomOptions.wheel) {
      // Mouse-wheel.
      Blockly.bindEventWithChecks_(this.svgGroup_, 'wheel', this,
          this.onMouseWheel_);
    }
  }

  /*
   * The palette is culled too.
   *
   * This used to skip flyouts, on the grounds that a palette is short enough
   * that culling it buys nothing.  That is true of Scratch's own palette, at
   * about a hundred and fifty blocks.  It is not true of a project that brings
   * forty extensions with it: the palette then holds two thousand blocks and
   * fifteen thousand DOM nodes -- more than the rest of the editor put
   * together -- of which a dozen are on screen.  Scrolling it ran at 18fps and
   * everything else on the page paid for the layout too.
   *
   * The obstacle was the hit-target rectangle the flyout puts behind each
   * block, inserted before it in the canvas.  It now travels with its block;
   * see BlockSvg.setIntersects and VerticalFlyout.createRect_.
   */
  this.intersectionObserver = new Blockly.IntersectionObserver(this);
  if (!this.isFlyout) {
    // The text layer paints into a canvas positioned over the workspace, which
    // a flyout does not have; its labels stay as SVG.
    this.textLayer = new Blockly.TextLayer(this);
  }

  // Determine if there needs to be a category tree, or a simple list of
  // blocks.  This cannot be changed later, since the UI is very different.
  if (this.options.hasCategories) {
    /**
     * @type {Blockly.Toolbox}
     * @private
     */
    this.toolbox_ = new Blockly.Toolbox(this);
  }
  if (this.grid_) {
    this.grid_.update(this.scale);
  }
  this.recordCachedAreas();
  return this.svgGroup_;
};

/**
 * Dispose of this workspace.
 * Unlink from all DOM elements to prevent memory leaks.
 */
Blockly.WorkspaceSvg.prototype.dispose = function() {
  // Stop rerendering.
  this.rendered = false;
  if (this.currentGesture_) {
    this.currentGesture_.cancel();
  }
  // A wheel scroll parks the canvas on the drag surface and arms a timer to
  // put it back.  A workspace closed inside that window -- a panel shut just
  // after scrolling it -- would have the timer fire on a workspace that no
  // longer has a canvas to put back, and throw.
  if (this.wheelSettleTimeout_) {
    clearTimeout(this.wheelSettleTimeout_);
    this.wheelSettleTimeout_ = null;
  }
  if (this.intersectionObserver) {
    this.intersectionObserver.dispose();
    this.intersectionObserver = null;
  }
  Blockly.WorkspaceSvg.superClass_.dispose.call(this);
  if (this.svgGroup_) {
    goog.dom.removeNode(this.svgGroup_);
    this.svgGroup_ = null;
  }
  this.svgBlockCanvas_ = null;
  this.svgBubbleCanvas_ = null;
  if (this.toolbox_) {
    this.toolbox_.dispose();
    this.toolbox_ = null;
  }
  if (this.flyout_) {
    this.flyout_.dispose();
    this.flyout_ = null;
  }
  if (this.trashcan) {
    this.trashcan.dispose();
    this.trashcan = null;
  }
  if (this.scrollbar) {
    this.scrollbar.dispose();
    this.scrollbar = null;
  }
  if (this.zoomControls_) {
    this.zoomControls_.dispose();
    this.zoomControls_ = null;
  }

  if (this.audioManager_) {
    this.audioManager_.dispose();
    this.audioManager_ = null;
  }

  if (this.grid_) {
    this.grid_.dispose();
    this.grid_ = null;
  }

  if (this.toolboxCategoryCallbacks_) {
    this.toolboxCategoryCallbacks_ = null;
  }
  if (this.flyoutButtonCallbacks_) {
    this.flyoutButtonCallbacks_ = null;
  }
  if (!this.options.parentWorkspace) {
    // Top-most workspace.  Dispose of the div that the
    // SVG is injected into (i.e. injectionDiv).
    goog.dom.removeNode(this.getParentSvg().parentNode);
  }
  if (this.resizeHandlerWrapper_) {
    Blockly.unbindEvent_(this.resizeHandlerWrapper_);
    this.resizeHandlerWrapper_ = null;
  }
  if (this.documentMouseDownWrapper_) {
    Blockly.unbindEvent_(this.documentMouseDownWrapper_);
    this.documentMouseDownWrapper_ = null;
  }
  // 标签层：排着的重画作废，画布的像素当场还掉（不等 GC 收走那张画布）。
  if (this.textLayer) {
    this.textLayer.dispose();
    this.textLayer.releaseCanvas();
    this.textLayer = null;
  }
};

/**
 * Obtain a newly created block.
 * @param {?string} prototypeName Name of the language object containing
 *     type-specific functions for this block.
 * @param {string=} opt_id Optional ID.  Use this ID if provided, otherwise
 *     create a new ID.
 * @return {!Blockly.BlockSvg} The created block.
 */
Blockly.WorkspaceSvg.prototype.newBlock = function(prototypeName, opt_id) {
  return new Blockly.BlockSvg(this, prototypeName, opt_id);
};

/**
 * Add a trashcan.
 * @param {number} bottom Distance from workspace bottom to bottom of trashcan.
 * @return {number} Distance from workspace bottom to the top of trashcan.
 * @private
 */
Blockly.WorkspaceSvg.prototype.addTrashcan_ = function(bottom) {
  /** @type {Blockly.Trashcan} */
  this.trashcan = new Blockly.Trashcan(this);
  var svgTrashcan = this.trashcan.createDom();
  this.svgGroup_.insertBefore(svgTrashcan, this.svgBlockCanvas_);
  return this.trashcan.init(bottom);
};

/**
 * Add zoom controls.
 * @param {number} bottom Distance from workspace bottom to bottom of controls.
 * @return {number} Distance from workspace bottom to the top of controls.
 * @private
 */
Blockly.WorkspaceSvg.prototype.addZoomControls_ = function(bottom) {
  /** @type {Blockly.ZoomControls} */
  this.zoomControls_ = new Blockly.ZoomControls(this);
  var svgZoomControls = this.zoomControls_.createDom();
  this.svgGroup_.appendChild(svgZoomControls);
  return this.zoomControls_.init(bottom);
};

/**
 * Add a flyout element in an element with the given tag name.
 * @param {string} tagName What type of tag the flyout belongs in.
 * @return {!Element} The element containing the flyout DOM.
 * @private
 */
Blockly.WorkspaceSvg.prototype.addFlyout_ = function(tagName) {
  var workspaceOptions = {
    disabledPatternId: this.options.disabledPatternId,
    parentWorkspace: this,
    RTL: this.RTL,
    oneBasedIndex: this.options.oneBasedIndex,
    horizontalLayout: this.horizontalLayout,
    toolboxPosition: this.options.toolboxPosition,
    stackGlowFilterId: this.options.stackGlowFilterId
  };
  if (this.horizontalLayout) {
    this.flyout_ = new Blockly.HorizontalFlyout(workspaceOptions);
  } else {
    this.flyout_ = new Blockly.VerticalFlyout(workspaceOptions);
  }
  this.flyout_.autoClose = false;

  // Return the element  so that callers can place it in their desired
  // spot in the DOM.  For example, mutator flyouts do not go in the same place
  // as main workspace flyouts.
  return this.flyout_.createDom(tagName);
};

/**
 * Getter for the flyout associated with this workspace.  This flyout may be
 * owned by either the toolbox or the workspace, depending on toolbox
 * configuration.  It will be null if there is no flyout.
 * @return {Blockly.Flyout} The flyout on this workspace.
 * @package
 */
Blockly.WorkspaceSvg.prototype.getFlyout = function() {
  if (this.flyout_) {
    return this.flyout_;
  }
  if (this.toolbox_) {
    return this.toolbox_.flyout_;
  }
  return null;
};

/**
 * Getter for the toolbox associated with this workspace, if one exists.
 * @return {Blockly.Toolbox} The toolbox on this workspace.
 * @package
 */
Blockly.WorkspaceSvg.prototype.getToolbox = function() {
  return this.toolbox_;
};

/**
 * Update items that use screen coordinate calculations
 * because something has changed (e.g. scroll position, window size).
 * @private
 */
Blockly.WorkspaceSvg.prototype.updateScreenCalculations_ = function() {
  this.updateInverseScreenCTM();
  this.recordCachedAreas();
};

/**
 * If enabled, resize the parts of the workspace that change when the workspace
 * contents (e.g. block positions) change.  This will also scroll the
 * workspace contents if needed.
 * @package
 */
Blockly.WorkspaceSvg.prototype.resizeContents = function() {
  if (!this.resizesEnabled_ || !this.rendered) {
    return;
  }
  if (this.scrollbar) {
    /*
     * 重算内容边界不该把视图挪走。
     *
     * scrollbar.resize() 会按新的内容边界把滚动位置夹回合法范围。平时无所谓，可
     * 一旦有块离开这个工作区（跨窗口拖走、删掉、拖进积木栏），边界立刻缩小，视图
     * 就被夹着跳一下 —— 实测把一个远处的块拿掉，视图从 406,244 跳到 54,54。
     *
     * 更糟的是拖动过程中：视图跳了，可鼠标没动，于是手里那块积木和指针的相对位置
     * 当场错开，看着像积木自己挣脱了。
     *
     * 所以量完之后把滚动位置放回去。这里只管「不要自己乱动」，真正需要挪视图的地方
     * （scroll、scrollbar.set、centerOnBlock）都是显式调用，不走这条路。
     *
     * TODO(picklesrus): Once rachel-fenichel's scrollbar refactoring
     * is complete, call the method that only resizes scrollbar
     * based on contents.
     */
    var keepX = this.scrollX;
    var keepY = this.scrollY;
    this.scrollbar.resize();
    if (this.scrollX !== keepX || this.scrollY !== keepY) {
      /*
       * 用 scrollbar.set 而不是直接改 scrollX —— 那两个数只是记录，滚动条自己的
       * 位置和画布的 transform 都要跟着一起回去，否则下次拖滚动条会从错的地方开始。
       *
       * 换算照 WorkspaceSvg.prototype.scroll 那一句：set 收的是滚动条自己的坐标，
       * 跟 scrollX 差一个负号再减去内容原点。这个符号很容易写反 —— 写成加号的话
       * 视图会跳到几千像素开外（实测 406,244 变成 -3412,-2669）。
       */
      var metrics = this.getMetrics();
      if (metrics) {
        this.scrollbar.set(
            -keepX - metrics.contentLeft, -keepY - metrics.contentTop);
      }
    }
  }
  this.updateInverseScreenCTM();
};

/**
 * The group every frame on this workspace is drawn in: the first child of the
 * block canvas, so that frames are always under every block and move and zoom
 * with them.  Made the first time a frame asks for it.
 * @return {Element} The group, or null if the workspace has no canvas.
 * @package
 */
Blockly.WorkspaceSvg.prototype.getFrameLayer = function() {
  var canvas = this.svgBlockCanvas_;
  if (!canvas) {
    return null;
  }
  if (!this.frameLayer_) {
    this.frameLayer_ = Blockly.utils.createSvgElement('g',
        {'class': 'blocklyFrameLayer'}, null);
  }
  if (this.frameLayer_.parentNode !== canvas) {
    canvas.insertBefore(this.frameLayer_, canvas.firstChild);
  }
  return this.frameLayer_;
};

/**
 * Light up the frame a dragged stack would drop into, and put out whichever
 * one was lit before.
 *
 * Dropping a stack into a frame changes what moving, collapsing and deleting
 * that frame will do to it, and until now nothing on screen said so until
 * after the drop.
 *
 * @param {Blockly.BlockSvg} block The stack being dragged, or null to clear.
 * @param {Blockly.BlockDragger=} opt_dragger The drag, which remembers where
 *     the stack came from.  Moving a stack within its original frame does not
 *     light that frame up.
 * @package
 */
Blockly.WorkspaceSvg.prototype.highlightFrameForBlock = function(block, opt_dragger) {
  // Exactly the frame the drop would file it in; see frameForDrop.
  var target = block ? this.frameForDrop(block) : null;
  if (target && (target.locked || target.isCollapsed)) {
    target = null;
  }
  if (target && opt_dragger &&
      opt_dragger.isSourceFrame_(target, opt_dragger.highlightSourceFrame_) &&
      !opt_dragger.hasIncomingFollower_(this, target)) {
    target = null;
  }
  if (target === this.highlightedFrame_) {
    return;
  }
  if (this.highlightedFrame_ && this.highlightedFrame_.setHighlighted) {
    this.highlightedFrame_.setHighlighted(false);
  }
  this.highlightedFrame_ = target;
  if (target) {
    target.setHighlighted(true);
  }
};

Blockly.WorkspaceSvg.prototype.queueIntersectionCheck = function() {
  if (this.intersectionObserver) {
    this.intersectionObserver.queueIntersectionCheck();
  }
};

/**
 * Resize and reposition all of the workspace chrome (toolbox,
 * trash, scrollbars etc.)
 * This should be called when something changes that
 * requires recalculating dimensions and positions of the
 * trash, zoom, toolbox, etc. (e.g. window resize).
 */
Blockly.WorkspaceSvg.prototype.resize = function() {
  if (this.toolbox_) {
    this.toolbox_.position();
  }
  if (this.flyout_) {
    this.flyout_.position();
  }
  if (this.trashcan) {
    this.trashcan.position();
  }
  if (this.zoomControls_) {
    this.zoomControls_.position();
  }
  if (this.scrollbar) {
    this.scrollbar.resize();
  }
  this.updateScreenCalculations_();
  this.queueIntersectionCheck();
  if (this.textLayer) {
    this.textLayer.resize();
    this.textLayer.scheduleDraw();
  }
};

/**
 * Resizes and repositions workspace chrome if the page has a new
 * scroll position.
 * @package
 */
Blockly.WorkspaceSvg.prototype.updateScreenCalculationsIfScrolled
    = function() {
  /* eslint-disable indent */
  var currScroll = goog.dom.getDocumentScroll();
  if (!goog.math.Coordinate.equals(this.lastRecordedPageScroll_,
     currScroll)) {
    this.lastRecordedPageScroll_ = currScroll;
    this.updateScreenCalculations_();
  }
}; /* eslint-enable indent */

/**
 * Get the SVG element that forms the drawing surface.
 * @return {!Element} SVG element.
 */
Blockly.WorkspaceSvg.prototype.getCanvas = function() {
  return this.svgBlockCanvas_;
};

/**
 * Get the SVG element that forms the bubble surface.
 * @return {!SVGGElement} SVG element.
 */
Blockly.WorkspaceSvg.prototype.getBubbleCanvas = function() {
  return this.svgBubbleCanvas_;
};

/**
 * Get the SVG element that contains this workspace.
 * @return {!Element} SVG element.
 */
Blockly.WorkspaceSvg.prototype.getParentSvg = function() {
  if (this.cachedParentSvg_) {
    return this.cachedParentSvg_;
  }
  var element = this.svgGroup_;
  while (element) {
    if (element.tagName == 'svg') {
      this.cachedParentSvg_ = element;
      return element;
    }
    element = element.parentNode;
  }
  return null;
};

/**
 * Bumped whenever any block in this workspace is moved or re-rendered.
 * Cached block geometry is keyed off it.
 * @type {number}
 * @package
 */
Blockly.WorkspaceSvg.prototype.geometryGeneration_ = 0;

/**
 * How many stacks currently have a detached tail.
 * @type {number}
 * @package
 */
Blockly.WorkspaceSvg.prototype.tailCullCount_ = 0;

/**
 * How many blocks have had their own drawing stripped because they scrolled
 * off the top of the viewport.
 * @type {number}
 * @package
 */
Blockly.WorkspaceSvg.prototype.blankedCount_ = 0;

/**
 * Stacks that rendering put back together and that still need trimming.
 * @type {Array.<!Blockly.BlockSvg>}
 * @private
 */
Blockly.WorkspaceSvg.prototype.pendingRecull_ = null;

/**
 * Whether a trimming pass is already queued.
 * @type {boolean}
 * @private
 */
Blockly.WorkspaceSvg.prototype.recullScheduled_ = false;

/**
 * Ask for a stack's tail to be culled again once the current task finishes.
 *
 * Rendering has to reattach a culled stack in order to lay it out.  A single
 * drop runs a dozen renders in one event handler, so trimming after each of
 * them would attach and detach tens of thousands of nodes over and over.
 * Batching means one cycle per task, still before the browser lays anything
 * out.
 *
 * @param {!Blockly.BlockSvg} block The top block of the stack.
 * @package
 */
Blockly.WorkspaceSvg.prototype.scheduleRecull = function(block) {
  if (!this.intersectionObserver) {
    return;
  }
  if (!this.pendingRecull_) {
    this.pendingRecull_ = [];
  }
  if (this.pendingRecull_.indexOf(block) == -1) {
    this.pendingRecull_.push(block);
  }
  if (this.recullScheduled_) {
    return;
  }
  this.recullScheduled_ = true;
  var workspace = this;
  var flush = function() {
    workspace.recullScheduled_ = false;
    var pending = workspace.pendingRecull_ || [];
    workspace.pendingRecull_ = null;
    if (!workspace.intersectionObserver) {
      return;
    }
    for (var i = 0; i < pending.length; i++) {
      // A stack that was deleted or plugged into another one in the meantime
      // is no longer a stack of ours to trim.
      if (pending[i].workspace == workspace && !pending[i].getParent()) {
        workspace.intersectionObserver.recullStack(pending[i]);
      }
    }
  };
  // A microtask runs at the end of the current task, before layout.
  if (typeof Promise == 'function') {
    Promise.resolve().then(flush);
  } else {
    setTimeout(flush, 0);
  }
};

/**
 * Invalidate every cached block bounding rectangle in this workspace.
 * @package
 */
Blockly.WorkspaceSvg.prototype.bumpGeometryGeneration = function() {
  this.geometryGeneration_++;
};

/**
 * Note that a comment or bubble has moved, resized, opened or closed.
 *
 * The label canvas paints above everything, so it hands a script's labels back
 * to their own SVG text while a comment covers it.  None of that goes through
 * bumpGeometryGeneration -- no block moved -- and dragging a comment does not
 * translate the workspace or render a block either, so without this the canvas
 * is never asked to repaint and the words stay showing through the comment.
 *
 * Cheap to call from anywhere: the draw itself is coalesced onto a frame and
 * then does nothing unless a comment really did move.
 * @package
 */
Blockly.WorkspaceSvg.prototype.commentGeometryChanged = function() {
  if (this.textLayer) {
    this.textLayer.scheduleDraw();
  }
};

/**
 * Translate this workspace to new coordinates.
 * @param {number} x Horizontal translation.
 * @param {number} y Vertical translation.
 */
Blockly.WorkspaceSvg.prototype.translate = function(x, y) {
  if (this.useWorkspaceDragSurface_ && this.isDragSurfaceActive_) {
    this.workspaceDragSurface_.translateSurface(x,y);
  } else {
    var translation = 'translate(' + x + ',' + y + ') ' +
        'scale(' + this.scale + ')';
    this.svgBlockCanvas_.setAttribute('transform', translation);
    this.svgBubbleCanvas_.setAttribute('transform', translation);
  }
  // Now update the block drag surface if we're using one.
  if (this.blockDragSurface_) {
    this.blockDragSurface_.translateAndScaleGroup(x, y, this.scale);
  }
  this.queueIntersectionCheck();
  if (this.textLayer && !(this.intersectionObserver &&
      this.intersectionObserver.intersectionCheckQueued)) {
    // Labels are painted in the same frame the canvas moves, or they lag the
    // blocks they belong to.  Normally the culling pass queued just above
    // does it; this covers the case where there is nothing to queue.
    this.textLayer.draw();
  }
};

/**
 * Called at the end of a workspace drag to take the contents
 * out of the drag surface and put them back into the workspace SVG.
 * Does nothing if the workspace drag surface is not enabled.
 * @package
 */
Blockly.WorkspaceSvg.prototype.resetDragSurface = function() {
  // Don't do anything if we aren't using a drag surface.
  if (!this.useWorkspaceDragSurface_) {
    return;
  }
  // Nothing to hand back if the canvas is not parked.  Doing it twice throws
  // out of clearAndHide, and a throw here strands the gesture that was being
  // ended: the workspace then follows the pointer with no button held.
  if (!this.isDragSurfaceActive_) {
    return;
  }

  this.isDragSurfaceActive_ = false;

  var trans = this.workspaceDragSurface_.getSurfaceTranslation();
  this.workspaceDragSurface_.clearAndHide(this.svgGroup_);
  var translation = 'translate(' + trans.x + ',' + trans.y + ') ' +
      'scale(' + this.scale + ')';
  this.svgBlockCanvas_.setAttribute('transform', translation);
  this.svgBubbleCanvas_.setAttribute('transform', translation);
};

/**
 * Called at the beginning of a workspace drag to move contents of
 * the workspace to the drag surface.
 * Does nothing if the drag surface is not enabled.
 * @package
 */
Blockly.WorkspaceSvg.prototype.setupDragSurface = function() {
  // Don't do anything if we aren't using a drag surface.
  if (!this.useWorkspaceDragSurface_) {
    return;
  }

  // A zoom preview parks the canvas on this same surface and hands it back
  // when the wheel settles.  Starting a gesture on top of one meant the settle
  // fired mid-drag, took the canvas away, and the gesture's own reset then
  // threw -- leaving the workspace stuck to the pointer.  Commit the preview so
  // the gesture starts from a canvas that nothing else owns.
  if (this.zoomPreviewActive_) {
    this.commitZoomPreview_();
  }

  // This can happen if the user starts a drag, mouses up outside of the
  // document where the mouseup listener is registered (e.g. outside of an
  // iframe) and then moves the mouse back in the workspace.  On mobile and ff,
  // we get the mouseup outside the frame. On chrome and safari desktop we do
  // not.
  if (this.isDragSurfaceActive_) {
    return;
  }

  this.isDragSurfaceActive_ = true;

  // Figure out where we want to put the canvas back.  The order
  // in the is important because things are layered.
  var previousElement = this.svgBlockCanvas_.previousSibling;
  var width = parseInt(this.getParentSvg().getAttribute('width'), 10);
  var height = parseInt(this.getParentSvg().getAttribute('height'), 10);
  var coord = Blockly.utils.getRelativeXY(this.svgBlockCanvas_);
  // Clip the surface to the injection area, not to the workspace area.
  // Excluding the toolbox cut every block off at the flyout's right edge for
  // as long as a gesture lasted: blocks legitimately extend under the palette,
  // they are simply hidden there once an embedder gives the palette a
  // background.  The toolbox carries z-index 40 and the surface carries none,
  // so the toolbox paints above it without any clipping.
  this.workspaceDragSurface_.setClipWindow(0, 0, width, height);
  // 在搬画布之前量：搬完再量会多逼一次布局。
  this.workspaceDragSurface_.setHoles(this.dragSurfaceHoles_(width, height));
  this.workspaceDragSurface_.setContentsAndShow(this.svgBlockCanvas_,
      this.svgBubbleCanvas_, previousElement, width, height, this.scale);
  this.workspaceDragSurface_.translateSurface(coord.x, coord.y);
  // Attach a margin of slack now, because culling pauses for the duration of
  // the gesture.
  if (this.intersectionObserver) {
    this.intersectionObserver.primeForGesture();
  }
};

/**
 * Where the zoom controls and the trashcan are, as holes for the workspace
 * drag surface (see WorkspaceDragSurfaceSvg.setHoles).
 *
 * 用 getBoundingClientRect 量：缩放按钮靠右让位是 CSS transform，控件自己的 left_ / top_
 * 里没有。嵌在社区站里宿主会把编辑器整体缩放，量出来的屏幕像素按比例换回这一层的坐标。
 * @param {number} width Width of the drag surface in its own pixels.
 * @param {number} height Height of the drag surface in its own pixels.
 * @return {string} Path data, '' when there is nothing to cut.
 * @private
 */
Blockly.WorkspaceSvg.prototype.dragSurfaceHoles_ = function(width, height) {
  var parts = [];
  if (this.zoomControls_) {
    parts.push(this.zoomControls_.svgGroup_);
  }
  if (this.trashcan) {
    parts.push(this.trashcan.svgGroup_);
  }
  if (!parts.length || !(width > 0) || !(height > 0)) {
    return '';
  }
  var base = this.getParentSvg().getBoundingClientRect();
  var sx = base.width ? width / base.width : 1;
  var sy = base.height ? height / base.height : 1;
  var holes = '';
  for (var i = 0; i < parts.length; i++) {
    var el = parts[i];
    if (!el || !el.parentNode || el.style.display === 'none') {
      continue;
    }
    var r = el.getBoundingClientRect();
    if (!r.width || !r.height) {
      continue;
    }
    var x = Math.max(0, (r.left - base.left) * sx);
    var y = Math.max(0, (r.top - base.top) * sy);
    var x2 = Math.min(width, (r.right - base.left) * sx);
    var y2 = Math.min(height, (r.bottom - base.top) * sy);
    if (x2 <= x || y2 <= y) {
      continue;
    }
    // 反着绕，默认的 nonzero 规则就把它当洞。
    holes += 'M' + x + ',' + y + 'V' + y2 + 'H' + x2 + 'V' + y + 'Z';
  }
  return holes;
};

/**
 * @return {?Blockly.BlockDragSurfaceSvg} This workspace's block drag surface,
 *     if one is in use.
 * @package
 */
Blockly.WorkspaceSvg.prototype.getBlockDragSurface = function() {
  return this.blockDragSurface_;
};

/**
 * Returns the horizontal offset of the workspace.
 * Intended for LTR/RTL compatibility in XML.
 * @return {number} Width.
 */
Blockly.WorkspaceSvg.prototype.getWidth = function() {
  var metrics = this.getMetrics();
  return metrics ? metrics.viewWidth / this.scale : 0;
};

/**
 * Toggles the visibility of the workspace.
 * Currently only intended for main workspace.
 * @param {boolean} isVisible True if workspace should be visible.
 */
Blockly.WorkspaceSvg.prototype.setVisible = function(isVisible) {

  // Tell the scrollbar whether its container is visible so it can
  // tell when to hide itself.
  if (this.scrollbar) {
    this.scrollbar.setContainerVisible(isVisible);
  }

  // Tell the flyout whether its container is visible so it can
  // tell when to hide itself.
  if (this.getFlyout()) {
    this.getFlyout().setContainerVisible(isVisible);
  }

  this.getParentSvg().style.display = isVisible ? 'block' : 'none';
  if (this.toolbox_) {
    // Currently does not support toolboxes in mutators.
    this.toolbox_.HtmlDiv.style.display = isVisible ? 'block' : 'none';
  }
  if (isVisible) {
    this.render();
    // The window may have changed size while the workspace was hidden.
    // Resize recalculates scrollbar position, delete areas, etc.
    this.resize();
  } else {
    Blockly.hideChaff(true);
    Blockly.DropDownDiv.hideWithoutAnimation();
  }
  this.isVisible_ = isVisible;
};

/**
 * Render all blocks in workspace.
 */
Blockly.WorkspaceSvg.prototype.render = function() {
  // Generate list of all blocks.
  var blocks = this.getAllBlocks();
  // Render each block.
  for (var i = blocks.length - 1; i >= 0; i--) {
    blocks[i].render(false);
  }
};

/**
 * Was used back when block highlighting (for execution) and block selection
 * (for editing) were the same thing.
 * Any calls of this function can be deleted.
 * @deprecated October 2016
 */
Blockly.WorkspaceSvg.prototype.traceOn = function() {
  console.warn('Deprecated call to traceOn, delete this.');
};

/**
 * Highlight or unhighlight a block in the workspace.  Block highlighting is
 * often used to visually mark blocks currently being executed.
 * @param {?string} id ID of block to highlight/unhighlight,
 *   or null for no block (used to unhighlight all blocks).
 * @param {boolean=} opt_state If undefined, highlight specified block and
 * automatically unhighlight all others.  If true or false, manually
 * highlight/unhighlight the specified block.
 */
Blockly.WorkspaceSvg.prototype.highlightBlock = function(id, opt_state) {
  if (opt_state === undefined) {
    // Unhighlight all blocks.
    for (var i = 0, block; block = this.highlightedBlocks_[i]; i++) {
      block.setHighlighted(false);
    }
    this.highlightedBlocks_.length = 0;
  }
  // Highlight/unhighlight the specified block.
  var block = id ? this.getBlockById(id) : null;
  if (block) {
    var state = (opt_state === undefined) || opt_state;
    // Using Set here would be great, but at the cost of IE10 support.
    if (!state) {
      goog.array.remove(this.highlightedBlocks_, block);
    } else if (this.highlightedBlocks_.indexOf(block) == -1) {
      this.highlightedBlocks_.push(block);
    }
    block.setHighlighted(state);
  }
};

/**
 * Glow/unglow a block in the workspace.
 * @param {?string} id ID of block to find.
 * @param {boolean} isGlowingBlock Whether to glow the block.
 */
Blockly.WorkspaceSvg.prototype.glowBlock = function(id, isGlowingBlock) {
  var block = null;
  if (id) {
    block = this.getBlockById(id);
    if (!block) {
      throw 'Tried to glow block that does not exist.';
    }
  }
  block.setGlowBlock(isGlowingBlock);
};

/**
 * Glow/unglow a stack in the workspace.
 * @param {?string} id ID of block which starts the stack.
 * @param {boolean} isGlowingStack Whether to glow the stack.
 */
Blockly.WorkspaceSvg.prototype.glowStack = function(id, isGlowingStack) {
  var block = null;
  if (id) {
    block = this.getBlockById(id);
    if (!block) {
      throw 'Tried to glow stack on block that does not exist.';
    }
  }
  block.setGlowStack(isGlowingStack);
};

/**
 * Visually report a value associated with a block.
 * In Scratch, appears as a pop-up next to the block when a reporter block is clicked.
 * @param {?string} id ID of block to report associated value.
 * @param {?string} value String value to visually report.
 */
Blockly.WorkspaceSvg.prototype.reportValue = function(id, value) {
  var block = this.getBlockById(id);
  if (!block) {
    throw 'Tried to report value on block that does not exist.';
  }
  Blockly.DropDownDiv.hideWithoutAnimation();
  Blockly.DropDownDiv.clearContent();
  var contentDiv = Blockly.DropDownDiv.getContentDiv();
  var valueReportBox = goog.dom.createElement('div');
  valueReportBox.setAttribute('class', 'valueReportBox');
  valueReportBox.innerHTML = Blockly.scratchBlocksUtils.encodeEntities(value);
  // use to get focus and event priority
  valueReportBox.setAttribute("tabindex", "0");
  valueReportBox.onkeydown = (event) => {
    if ((event.altKey || event.ctrlKey || event.metaKey) && event.code === "KeyC") {
      event.stopPropagation();
    }
  };
  contentDiv.appendChild(valueReportBox);
  Blockly.DropDownDiv.setColour(
      Blockly.Colours.valueReportBackground,
      Blockly.Colours.valueReportBorder
  );
  Blockly.DropDownDiv.showPositionedByBlock(this, block);
};

/**
 * Paste the provided block onto the workspace.
 * @param {!Element} xmlBlock XML block element.
 * @param {goog.math.Coordinate=} opt_at Where its top-left corner goes, in
 *     workspace coordinates.  Without it the paste goes where the original
 *     was, offset so the two can be told apart.
 */
Blockly.WorkspaceSvg.prototype.paste = function(xmlBlock, opt_at) {
  if (!this.rendered) {
    return;
  }
  if (this.currentGesture_) {
    this.currentGesture_.cancel();  // Dragging while pasting?  No.
  }
  if (xmlBlock.tagName.toLowerCase() == 'comment') {
    this.pasteWorkspaceComment_(xmlBlock, opt_at);
  } else if (xmlBlock.tagName.toLowerCase() == 'custom-frame') {
    this.pasteFrame_(xmlBlock, opt_at);
  } else {
    this.pasteBlock_(xmlBlock, opt_at);
  }
};

/**
 * Paste the provided block onto the workspace.
 * @param {!Element} xmlBlock XML block element.
 * @param {goog.math.Coordinate=} opt_at Where its top-left corner goes; see
 *     paste.
 */
Blockly.WorkspaceSvg.prototype.pasteBlock_ = function(xmlBlock, opt_at) {
  Blockly.Events.disable();
  try {
    var block = Blockly.Xml.domToBlock(xmlBlock, this);
    // Scratch-specific: Give shadow dom new IDs to prevent duplicating on paste
    Blockly.scratchBlocksUtils.changeObscuredShadowIds(block);

    // At the pointer, or else where the original was.
    var blockX;
    var blockY;
    if (opt_at) {
      blockX = opt_at.x;
      blockY = opt_at.y;
    } else {
      blockX = parseInt(xmlBlock.getAttribute('x'), 10);
      blockY = parseInt(xmlBlock.getAttribute('y'), 10);
      if (this.RTL) {
        blockX = -blockX;
      }
    }
    if (!isNaN(blockX) && !isNaN(blockY)) {
      // Offset block until not clobbering another block and not in connection
      // distance with neighbouring blocks.  At the pointer only the first
      // counts: the block goes where it was asked to, and a second paste
      // without moving the pointer steps aside rather than covering the first.
      do {
        var collide = false;
        var allBlocks = this.getAllBlocks();
        for (var i = 0, otherBlock; otherBlock = allBlocks[i]; i++) {
          var otherXY = otherBlock.getRelativeToSurfaceXY();
          if (Math.abs(blockX - otherXY.x) <= 1 &&
              Math.abs(blockY - otherXY.y) <= 1) {
            collide = true;
            break;
          }
        }
        if (!collide && !opt_at) {
          // Check for blocks in snap range to any of its connections.
          var connections = block.getConnections_(false);
          for (var i = 0, connection; connection = connections[i]; i++) {
            var neighbour = connection.closest(Blockly.SNAP_RADIUS,
                new goog.math.Coordinate(blockX, blockY));
            if (neighbour.connection) {
              collide = true;
              break;
            }
          }
        }
        if (collide) {
          if (this.RTL) {
            blockX -= Blockly.SNAP_RADIUS;
          } else {
            blockX += Blockly.SNAP_RADIUS;
          }
          blockY += Blockly.SNAP_RADIUS * 2;
        }
      } while (collide);
      block.moveBy(blockX, blockY);
    }
  } finally {
    Blockly.Events.enable();
  }
  if (Blockly.Events.isEnabled() && !block.isShadow()) {
    Blockly.Events.fire(new Blockly.Events.BlockCreate(block));
  }
  // Pasted next to a copy inside a frame, it belongs in that frame too.
  this.updateFrameMembership([block]);
  block.select();
};

/**
 * Paste the provided frame, and the blocks it holds, onto the workspace.
 *
 * Offset from the original, and further until it is not sitting exactly on
 * top of another frame -- pasting twice should give two frames you can see.
 * The blocks are made where the frame will be, so nothing is moved after the
 * frame takes them.
 * @param {!Element} xmlFrame XML frame element, with its blocks as children.
 * @param {goog.math.Coordinate=} opt_at Where the frame's top-left corner
 *     goes; see paste.
 * @private
 */
Blockly.WorkspaceSvg.prototype.pasteFrame_ = function(xmlFrame, opt_at) {
  // The clipboard is pasted from again; what is changed below is this copy's.
  xmlFrame = xmlFrame.cloneNode(true);
  var frameX = parseFloat(xmlFrame.getAttribute('x')) || 0;
  var frameY = parseFloat(xmlFrame.getAttribute('y')) || 0;
  var dx = opt_at ? opt_at.x - frameX :
      (this.RTL ? -Blockly.SNAP_RADIUS : Blockly.SNAP_RADIUS);
  var dy = opt_at ? opt_at.y - frameY : Blockly.SNAP_RADIUS * 2;
  var frames = this.getAllFrames();
  var clash = function() {
    return frames.some(function(other) {
      return Math.abs(other.rect_.left - (frameX + dx)) <= 1 &&
          Math.abs(other.rect_.top - (frameY + dy)) <= 1;
    });
  };
  for (var tries = 0; tries < 50 && clash(); tries++) {
    dx += this.RTL ? -Blockly.SNAP_RADIUS : Blockly.SNAP_RADIUS;
    dy += Blockly.SNAP_RADIUS * 2;
  }

  var created = [];
  var frame = null;
  this.setResizesEnabled(false);
  Blockly.Events.disable();
  try {
    var ids = [];
    var children = Array.prototype.slice.call(xmlFrame.children);
    for (var j = 0; j < children.length; j++) {
      var xmlBlock = children[j];
      xmlBlock.setAttribute('id', Blockly.utils.genUid());
      var newBlock = Blockly.Xml.domToBlock(xmlBlock, this);
      // Scratch-specific: Give shadow dom new IDs to prevent duplicating on paste
      Blockly.scratchBlocksUtils.changeObscuredShadowIds(newBlock);
      var blockX = parseFloat(xmlBlock.getAttribute('x')) || 0;
      var blockY = parseFloat(xmlBlock.getAttribute('y')) || 0;
      var xy = newBlock.getRelativeToSurfaceXY();
      newBlock.moveBy(blockX + dx - xy.x, blockY + dy - xy.y);
      ids.push(newBlock.id);
      created.push(newBlock);
    }
    xmlFrame.setAttribute('blocks', ids.join(' '));
    xmlFrame.setAttribute('x', frameX + dx);
    xmlFrame.setAttribute('y', frameY + dy);
    frame = Blockly.Xml.domToFrame(xmlFrame, this);
  } finally {
    Blockly.Events.enable();
    this.setResizesEnabled(true);
  }
  if (Blockly.Events.isEnabled()) {
    // Blocks first: undo runs the group backwards, so the frame goes first and
    // lets go of them, then they go.
    for (var k = 0; k < created.length; k++) {
      Blockly.Events.fire(new Blockly.Events.BlockCreate(created[k]));
    }
    Blockly.Events.fire(new Blockly.Events.FrameCreate(frame));
  }
  frame.select();
};

/**
 * Paste the provided comment onto the workspace.
 * @param {!Element} xmlComment XML workspace comment element.
 * @param {goog.math.Coordinate=} opt_at Where its top-left corner goes; see
 *     paste.
 * @private
 */
Blockly.WorkspaceSvg.prototype.pasteWorkspaceComment_ = function(xmlComment, opt_at) {
  Blockly.Events.disable();
  try {
    var comment = Blockly.WorkspaceCommentSvg.fromXml(xmlComment, this);
    // fromXml has already put it where the original was, and moveBy is
    // relative.  (It used to be moved by the original's coordinates a second
    // time, which sent the copy twice as far from the origin.)
    if (opt_at) {
      var xy = comment.getRelativeToSurfaceXY();
      comment.moveBy(opt_at.x - xy.x, opt_at.y - xy.y);
    } else {
      // Offset so the two can be told apart.
      // TODO: (github.com/google/blockly/issues/1719) properly offset comment
      // such that it's not interfereing with any blocks
      comment.moveBy(this.RTL ? -50 : 50, 50);
    }
  } finally {
    Blockly.Events.enable();
  }
  if (Blockly.Events.isEnabled()) {
    Blockly.WorkspaceComment.fireCreateEvent(comment);
  }
  comment.select();
};

/**
 * Refresh the toolbox unless there's a drag in progress.
 * @private
 */
Blockly.WorkspaceSvg.prototype.refreshToolboxSelection_ = function() {
  // Updating the toolbox can be expensive. Don't do it when when it is
  // disabled.
  if (this.toolbox_) {
    if (this.toolbox_.flyout_ && !this.currentGesture_ &&
      this.toolboxRefreshEnabled_) {
      this.toolbox_.refreshSelection();
    }
  } else {
    var thisTarget = this.targetWorkspace;
    if (thisTarget && thisTarget.toolbox_ && thisTarget.toolbox_.flyout_ &&
      !thisTarget.currentGesture_ && thisTarget.toolboxRefreshEnabled_) {
      thisTarget.toolbox_.refreshSelection();
    }
  }
};

/**
 * Rename a variable by updating its name in the variable map.  Update the
 *     flyout to show the renamed variable immediately.
 * @param {string} id ID of the variable to rename.
 * @param {string} newName New variable name.
 * @param {!Boolean} not_fire_event True if the event should not be fired.
 * @package
 */
Blockly.WorkspaceSvg.prototype.renameVariableById = function(id, newName, not_fire_event) {
  Blockly.WorkspaceSvg.superClass_.renameVariableById.call(this, id, newName, not_fire_event);
  this.refreshToolboxSelection_();
};

/**
 * Delete a variable by the passed in ID.   Update the flyout to show
 *     immediately that the variable is deleted.
 * @param {string} id ID of variable to delete.
 * @package
 */
Blockly.WorkspaceSvg.prototype.deleteVariableById = function(id) {
  Blockly.WorkspaceSvg.superClass_.deleteVariableById.call(this, id);
  this.refreshToolboxSelection_();
};

/**
 * Force delete a variable from this workspace by the passed
 * in ID. But don't delete if it's used by blocks.
 * @param {string} id ID of variable to delete.
 */
Blockly.WorkspaceSvg.prototype.forceDeleteVariableById = function(id) {
  Blockly.WorkspaceSvg.superClass_.forceDeleteVariableById.call(this, id);
  this.refreshToolboxSelection_();
};

/**
 * Create a new variable with the given name.  Update the flyout to show the new
 *     variable immediately.
 * @param {string} name The new variable's name.
 * @param {string=} opt_type The type of the variable like 'int' or 'string'.
 *     Does not need to be unique. Field_variable can filter variables based on
 *     their type. This will default to '' which is a specific type.
 * @param {string=} opt_id The unique ID of the variable. This will default to
 *     a UUID.
 * @param {boolean=} opt_isLocal Whether the variable is locally scoped.
 * @param {boolean=} opt_isCloud Whether the variable is a cloud variable.
 * @return {?Blockly.VariableModel} The newly created variable.
 * @package
 */
Blockly.WorkspaceSvg.prototype.createVariable = function(name, opt_type, opt_id,
    opt_isLocal, opt_isCloud) {
  var variableInMap = (this.getVariable(name, opt_type) != null);
  var newVar = Blockly.WorkspaceSvg.superClass_.createVariable.call(
      this, name, opt_type, opt_id, opt_isLocal, opt_isCloud);
  // For performance reasons, only refresh the the toolbox for new variables.
  // Variables that already exist should already be there.
  if (!variableInMap && (opt_type != Blockly.BROADCAST_MESSAGE_VARIABLE_TYPE)) {
    this.refreshToolboxSelection_();
  }
  return newVar;
};

/**
 * Update cached areas for this workspace.
 */
Blockly.WorkspaceSvg.prototype.recordCachedAreas = function() {
  this.recordBlocksArea_();
  this.recordDeleteAreas_();
};

/**
 * Make a list of all the delete areas for this workspace.
 * @private
 */
Blockly.WorkspaceSvg.prototype.recordDeleteAreas_ = function() {
  if (this.trashcan) {
    this.deleteAreaTrash_ = this.trashcan.getClientRect();
  } else {
    this.deleteAreaTrash_ = null;
  }
  if (this.flyout_) {
    this.deleteAreaToolbox_ = this.flyout_.getClientRect();
  } else if (this.toolbox_) {
    this.deleteAreaToolbox_ = this.toolbox_.getClientRect();
  } else {
    this.deleteAreaToolbox_ = null;
  }
};

/**
 * Record where all of blocks GUI is on the screen
 * @private
 */
Blockly.WorkspaceSvg.prototype.recordBlocksArea_ = function() {
  var parentSvg = this.getParentSvg();
  if (parentSvg) {
    var bounds = parentSvg.getBoundingClientRect();
    this.blocksArea_ = new goog.math.Rect(bounds.left, bounds.top, bounds.width, bounds.height);
  } else {
    this.blocksArea_ = null;
  }
};

/**
 * Is the mouse event over the workspace svg group?
 * @param {!Event} e Mouse move event.
 * @return {?boolean} Whether the svgGroup node contains the mouse event target.
 */
Blockly.WorkspaceSvg.prototype.isInWorkspaceSvg = function(e) {
  return goog.dom.contains(this.svgGroup_, e.target);
};

/**
 * Is the mouse event over a delete area (toolbox or non-closing flyout)?
 * @param {!Event} e Mouse move event.
 * @return {?number} Null if not over a delete area, or an enum representing
 *     which delete area the event is over.
 */
Blockly.WorkspaceSvg.prototype.isDeleteArea = function(e) {
  var xy = new goog.math.Coordinate(e.clientX, e.clientY);
  if (this.deleteAreaTrash_ && this.deleteAreaTrash_.contains(xy)) {
    return Blockly.DELETE_AREA_TRASH;
  }
  if (this.deleteAreaToolbox_ && this.deleteAreaToolbox_.contains(xy)) {
    return Blockly.DELETE_AREA_TOOLBOX;
  }
  return Blockly.DELETE_AREA_NONE;
};

/**
 * Is the mouse event inside the blocks UI?
 * @param {!Event} e Mouse move event.
 * @return {boolean} True if event is within the bounds of the blocks UI or delete area
 */
Blockly.WorkspaceSvg.prototype.isInsideBlocksArea = function(e) {
  var xy = new goog.math.Coordinate(e.clientX, e.clientY);
  if (this.isDeleteArea(e) || (this.blocksArea_ && this.blocksArea_.contains(xy))) {
    return true;
  }
  return false;
};

/**
 * Handle a mouse-down on SVG drawing surface.
 * @param {!Event} e Mouse down event.
 * @private
 */
Blockly.WorkspaceSvg.prototype.onMouseDown_ = function(e) {
  if (this.resizingFrame) return;

  var gesture = this.getGesture(e);
  if (gesture) {
    gesture.handleWsStart(e, this);
  }
};

/**
 * Handle a mouse-down on document body.
 * @param {!Event} e Mouse down event.
 * @private
 */
Blockly.WorkspaceSvg.prototype.onDocumentMouseDown_ = function(e) {
  this.isWorkspaceFocused = e.target.contains(this.svgGroup_);
};

/**
 * Handle a mouse-over on SVG drawing surface.
 * @private
 */
Blockly.WorkspaceSvg.prototype.onMouseEnter_ = function() {
  this.isWorkspaceFocused = true;
};

/**
 * Handle a mouse-over on SVG drawing surface.
 * @private
 */
Blockly.WorkspaceSvg.prototype.onMouseLeave_ = function() {
  this.isWorkspaceFocused = false;
};

/**
 * Start tracking a drag of an object on this workspace.
 * @param {!Event} e Mouse down event.
 * @param {!goog.math.Coordinate} xy Starting location of object.
 */
Blockly.WorkspaceSvg.prototype.startDrag = function(e, xy) {
  // Record the starting offset between the bubble's location and the mouse.
  var point = Blockly.utils.mouseToSvg(e, this.getParentSvg(),
      this.getInverseScreenCTM());
  // Fix scale of mouse event.
  point.x /= this.scale;
  point.y /= this.scale;
  this.dragDeltaXY_ = goog.math.Coordinate.difference(xy, point);
};

/**
 * Track a drag of an object on this workspace.
 * @param {!Event} e Mouse move event.
 * @return {!goog.math.Coordinate} New location of object.
 */
Blockly.WorkspaceSvg.prototype.moveDrag = function(e) {
  var point = Blockly.utils.mouseToSvg(e, this.getParentSvg(),
      this.getInverseScreenCTM());
  // Fix scale of mouse event.
  point.x /= this.scale;
  point.y /= this.scale;
  return goog.math.Coordinate.sum(this.dragDeltaXY_, point);
};

/**
 * Is the user currently dragging a block or scrolling the flyout/workspace?
 * @return {boolean} True if currently dragging or scrolling.
 */
Blockly.WorkspaceSvg.prototype.isDragging = function() {
  return this.currentGesture_ && this.currentGesture_.isDragging();
};

/**
 * Is this workspace draggable and scrollable?
 * @return {boolean} True if this workspace may be dragged.
 */
Blockly.WorkspaceSvg.prototype.isDraggable = function() {
  return !!this.scrollbar;
};

/**
 * Handle a mouse-wheel on SVG drawing surface.
 * @param {!Event} e Mouse wheel event.
 * @private
 */
Blockly.WorkspaceSvg.prototype.onMouseWheel_ = function(e) {
  // A stack or a code frame being carried rides along with a plain scroll (see
  // carriedDragGesture_); anything else in flight, and any zoom, still ends.
  // TODO: compensate for coordinate skew during zoom too.
  var carrying = e.ctrlKey ? null : this.carriedDragGesture_();
  if (this.currentGesture_ && this.currentGesture_ !== carrying) {
    this.currentGesture_.cancel();
  }

  // Multiplier variable, so that non-pixel-deltaModes are supported.
  // See LLK/scratch-blocks#1190.
  var multiplier = e.deltaMode === 0x1 ? Blockly.LINE_SCROLL_MULTIPLIER : 1;

  if (e.ctrlKey) {
    // The vertical scroll distance that corresponds to a click of a zoom button.
    var PIXELS_PER_ZOOM_STEP = 50;
    var delta = -e.deltaY / PIXELS_PER_ZOOM_STEP * multiplier;
    var position = Blockly.utils.mouseToSvg(e, this.getParentSvg(),
        this.getInverseScreenCTM());
    this.zoom(position.x, position.y, delta);
  } else {
    // This is a regular mouse wheel event - scroll the workspace
    // First hide the WidgetDiv without animation
    // (mouse scroll makes field out of place with div)
    Blockly.WidgetDiv.hide(true);
    Blockly.DropDownDiv.hideWithoutAnimation();

    // Scrolling moves the surface with a plain translation, which would drop the
    // preview's scale and show the blocks at the size the zoom started from.
    if (this.zoomPreviewActive_) {
      this.commitZoomPreview_();
    }

    var x = this.scrollX - e.deltaX * multiplier;
    var y = this.scrollY - e.deltaY * multiplier;

    if (e.shiftKey && e.deltaX === 0) {
      // Scroll horizontally (based on vertical scroll delta)
      // This is needed as for some browser/system combinations which do not
      // set deltaX. See #1662.
      x = this.scrollX - e.deltaY * multiplier;
      y = this.scrollY; // Don't scroll vertically
    }

    // Put the canvas on the drag surface for the duration of the gesture, the
    // same way dragging the background does, and reuse the metrics for the
    // whole burst instead of recomputing them per wheel event.
    if (!this.wheelScrolling_) {
      // scroll() works out the position from these metrics and hands it to the
      // scrollbars, which turn it back into a position through ratios of their
      // own.  If the content has changed since the scrollbars last measured
      // it, the two disagree, and every notch of a vertical scroll also moves
      // the workspace sideways.  Measuring both at once keeps them in step.
      if (this.scrollbar) {
        this.scrollbar.resize();
      }
      this.startDragMetrics = this.getMetrics();
    }
    this.beginWheelScroll_();
    var beforeX = this.scrollX;
    var beforeY = this.scrollY;
    this.scroll(x, y);
    if (carrying) {
      var dragger = carrying.isDraggingFrame_ ? carrying.frameDragger_ :
          carrying.blockDragger_;
      dragger.scrolledBy(this.scrollX - beforeX,
          this.scrollY - beforeY, carrying.mostRecentEvent_,
          carrying.currentDragDeltaXY_);
    }
  }
  e.preventDefault();
};

/**
 * The gesture carrying a stack or a code frame across this workspace, if there
 * is one.
 *
 * Scrolling with the wheel while holding a stack is how a stack gets carried
 * further than the screen is wide -- the stack stays under the pointer and the
 * workspace moves beneath it.  A code frame is carried the same way, with the
 * stacks it owns.  Cancelling the gesture instead dropped what was held
 * wherever it happened to be.  The gesture is not always this workspace's own:
 * one that began in a palette is held by the palette's workspace while its
 * stack is dragged here, so every workspace is asked.
 * @return {Blockly.Gesture} The gesture, or null.
 * @private
 */
Blockly.WorkspaceSvg.prototype.carriedDragGesture_ = function() {
  var mine = this.currentGesture_;
  var carries = function(gesture) {
    if (!gesture || !gesture.mostRecentEvent_ || !gesture.currentDragDeltaXY_) {
      return false;
    }
    if (gesture.isDraggingBlock_ && gesture.blockDragger_) {
      return gesture.blockDragger_.workspace_ === this;
    }
    if (gesture.isDraggingFrame_ && gesture.frameDragger_) {
      return gesture.frameDragger_.workspace_ === this;
    }
    return false;
  }.bind(this);
  if (carries(mine)) {
    return mine;
  }
  var db = Blockly.Workspace.WorkspaceDB_;
  for (var id in db) {
    if (carries(db[id].currentGesture_)) {
      return db[id].currentGesture_;
    }
  }
  return null;
};

/**
 * How long after the last wheel or zoom event the workspace comes off the drag
 * surface.
 *
 * Moving the canvas onto the surface costs one ~66ms frame while the browser
 * rasterises it into the new layer, so it is worth staying there through a
 * pause in the gesture rather than paying that again on the next flick.
 * @const
 */
Blockly.WorkspaceSvg.WHEEL_SETTLE_MS = 500;

/**
 * Start or extend a zoom gesture previewed on the drag surface.
 *
 * Changing the canvas scale re-rasterises everything on screen.  While a zoom
 * gesture is in flight the canvas is parked on the drag surface at the scale
 * it had when the gesture started, and the difference is shown as a transform
 * on the surface's HTML wrapper, which the compositor applies for free.  The
 * model (scale, scrollX, scrollY) is updated normally throughout, so the state
 * committed when the gesture settles is computed from scratch and cannot drift
 * from the preview.
 * @return {boolean} True if the zoom should be previewed rather than applied.
 * @private
 */
Blockly.WorkspaceSvg.prototype.beginZoomPreview_ = function() {
  if (!this.useWorkspaceDragSurface_ || this.currentGesture_) {
    return false;
  }
  if (!this.zoomPreviewActive_) {
    if (this.isDragSurfaceActive_) {
      return false;  // Something else owns the surface.
    }
    var translation = Blockly.utils.getRelativeXY(this.svgBlockCanvas_);
    this.setupDragSurface();
    this.zoomPreviewActive_ = true;
    this.zoomPreviewBaseScale_ = this.scale;
    this.zoomPreviewBaseX_ = translation.x;
    this.zoomPreviewBaseY_ = translation.y;
    this.zoomPreviewPrimedScale_ = this.scale;
  }
  if (this.zoomSettleTimeout_) {
    clearTimeout(this.zoomSettleTimeout_);
  }
  var workspace = this;
  this.zoomSettleTimeout_ = setTimeout(function() {
    workspace.zoomSettleTimeout_ = null;
    workspace.commitZoomPreview_();
  }, Blockly.WorkspaceSvg.WHEEL_SETTLE_MS);
  return true;
};

/**
 * Show the current scale and scroll as a transform on the drag surface.
 * @private
 */
Blockly.WorkspaceSvg.prototype.updateZoomPreview_ = function() {
  var metrics = this.getMetrics();
  // setContentsAndShow parks the canvas at translate(0,0) scale(baseScale) and
  // moves the translation onto the surface, so the surface transform is the
  // whole mapping: scale by how far the zoom has come, then translate to where
  // the model says the canvas belongs.  There is no base translation left in
  // the content to compensate for -- subtracting one offset the preview by
  // factor * baseTranslation, which is what made the blocks slide during a
  // zoom and snap back when it committed.
  var factor = this.scale / this.zoomPreviewBaseScale_;
  this.workspaceDragSurface_.previewTransform(
      this.scrollX + metrics.absoluteLeft,
      this.scrollY + metrics.absoluteTop, factor);
  // The grid is not on the surface, so it has to be told; it is one pattern, so
  // this costs nothing like what re-rasterising the blocks would.
  if (this.grid_) {
    this.grid_.update(this.scale);
    this.grid_.moveTo(this.scrollX + metrics.absoluteLeft,
        this.scrollY + metrics.absoluteTop);
  }
  // Zooming out brings in stacks that were culled, and the set is frozen for the
  // gesture: without this they stay missing until it settles while their labels
  // are already drawn.  Only when the view has grown past what is attached.
  if (this.intersectionObserver && this.scale < this.zoomPreviewPrimedScale_) {
    this.zoomPreviewPrimedScale_ = this.scale;
    this.intersectionObserver.primeForGesture();
  }
  if (this.textLayer) {
    // A preview never goes through translate, so without this the labels keep
    // the scale and origin they were last drawn at until the zoom settles --
    // half a second or more of text sitting away from its blocks.
    this.textLayer.draw();
  }
};

/**
 * Take the workspace off the drag surface and apply the scale and scroll the
 * model has arrived at.
 * @private
 */
Blockly.WorkspaceSvg.prototype.commitZoomPreview_ = function() {
  if (!this.zoomPreviewActive_) {
    return;
  }
  this.zoomPreviewActive_ = false;
  if (this.zoomSettleTimeout_) {
    clearTimeout(this.zoomSettleTimeout_);
    this.zoomSettleTimeout_ = null;
  }
  // Undo the preview before handing the canvas back, so resetDragSurface reads
  // a plain translation, then redo the whole thing properly.
  this.workspaceDragSurface_.previewTransform(
      this.zoomPreviewBaseX_, this.zoomPreviewBaseY_, 1);
  this.resetDragSurface();
  this.setScale(this.scale);
  // resetDragSurface restores the translation the canvas had when the gesture
  // started, and setScale goes through the scrollbars, so the canvas has to be
  // put where the model says before anything reads it back.
  var metrics = this.getMetrics();
  this.translate(this.scrollX + metrics.absoluteLeft,
      this.scrollY + metrics.absoluteTop);
  // setScale queues an intersection check, but it runs on a microtask and
  // would read the canvas before the translate above.  Run it synchronously
  // here instead, so culling is decided against the position committed and
  // does not depend on microtask ordering.
  if (this.intersectionObserver) {
    this.intersectionObserver.checkForIntersections();
  }
};

/**
 * Start or extend a wheel-scroll gesture.
 *
 * Dragging the background moves the canvas onto a surface translated with
 * translate3d, which the compositor handles for free.  Wheel scrolling used
 * the canvas transform directly, which re-rasterises everything on screen
 * every frame -- 21fps versus 60fps on a large project.  This puts the two on
 * the same path.
 * @private
 */
/**
 * Hand the canvas back if a wheel gesture or a zoom preview is still holding
 * the drag surface.  Safe to call at any time.
 * @private
 */
Blockly.WorkspaceSvg.prototype.releaseHeldDragSurface_ = function() {
  if (this.zoomPreviewActive_) {
    this.commitZoomPreview_();
  }
  if (!this.wheelOwnsDragSurface_ || !this.isDragSurfaceActive_) {
    return;
  }
  if (this.wheelSettleTimeout_) {
    clearTimeout(this.wheelSettleTimeout_);
    this.wheelSettleTimeout_ = null;
  }
  this.wheelScrolling_ = false;
  this.wheelOwnsDragSurface_ = false;
  this.resetDragSurface();
  if (this.intersectionObserver) {
    this.intersectionObserver.checkForIntersections();
  }
};

Blockly.WorkspaceSvg.prototype.beginWheelScroll_ = function() {
  if (this.useWorkspaceDragSurface_ && !this.isDragSurfaceActive_) {
    this.wheelOwnsDragSurface_ = true;
    this.setupDragSurface();
  }
  this.wheelScrolling_ = true;
  if (this.wheelSettleTimeout_) {
    clearTimeout(this.wheelSettleTimeout_);
  }
  var workspace = this;
  var settle = function() {
    workspace.wheelSettleTimeout_ = null;
    workspace.wheelScrolling_ = false;
    if (!workspace.wheelOwnsDragSurface_ || !workspace.isDragSurfaceActive_) {
      return;
    }
    if (workspace.currentGesture_) {
      // A gesture is in flight and is using the surface the wheel set up.
      // Taking it away now would pull the canvas out from under the drag, but
      // dropping the attempt leaves the canvas parked on the surface forever:
      // a block drag never calls resetDragSurface, so nothing else would hand
      // it back, and every later read of the canvas transform disagrees with
      // where the blocks actually are.  Try again once the gesture is over.
      workspace.wheelSettleTimeout_ =
          setTimeout(settle, Blockly.WorkspaceSvg.WHEEL_SETTLE_MS);
      return;
    }
    workspace.wheelOwnsDragSurface_ = false;
    workspace.resetDragSurface();
    if (workspace.intersectionObserver) {
      workspace.intersectionObserver.checkForIntersections();
    }
  };
  this.wheelSettleTimeout_ =
      setTimeout(settle, Blockly.WorkspaceSvg.WHEEL_SETTLE_MS);
};

/**
 * Calculate the bounding box for the blocks on the workspace.
 * Coordinate system: workspace coordinates.
 *
 * @return {Object} Contains the position and size of the bounding box
 *   containing the blocks on the workspace.
 */
Blockly.WorkspaceSvg.prototype.getBlocksBoundingBox = function() {
  var topBlocks = this.getTopBlocks(false).filter(i => !i.getSelfFrame() || !i.getSelfFrame().isCollapsed);
  var topComments = this.getTopComments(false);
  var topFrames = this.getTopFrames(false);
  var topElements = topBlocks.concat(topComments, topFrames);
  // There are no blocks, return empty rectangle.
  if (!topElements.length) {
    return {x: 0, y: 0, width: 0, height: 0};
  }

  // Initialize boundary using the first block.
  var boundary = topElements[0].getBoundingRectangle();

  // Start at 1 since the 0th block was used for initialization
  for (var i = 1; i < topElements.length; i++) {
    var blockBoundary = topElements[i].getBoundingRectangle();
    if (blockBoundary.topLeft.x < boundary.topLeft.x) {
      boundary.topLeft.x = blockBoundary.topLeft.x;
    }
    if (blockBoundary.bottomRight.x > boundary.bottomRight.x) {
      boundary.bottomRight.x = blockBoundary.bottomRight.x;
    }
    if (blockBoundary.topLeft.y < boundary.topLeft.y) {
      boundary.topLeft.y = blockBoundary.topLeft.y;
    }
    if (blockBoundary.bottomRight.y > boundary.bottomRight.y) {
      boundary.bottomRight.y = blockBoundary.bottomRight.y;
    }
  }
  return {
    x: boundary.topLeft.x,
    y: boundary.topLeft.y,
    width: boundary.bottomRight.x - boundary.topLeft.x,
    height: boundary.bottomRight.y - boundary.topLeft.y
  };
};

/**
 * Clean up the workspace by ordering all the blocks in a column.
 * @param {Blockly.BlockSvg=} block Building blocks that need to make space.
 */
Blockly.WorkspaceSvg.prototype.cleanUp = function(block) {
  this.setResizesEnabled(false);
  let makeSpaceForBlock = block && block.getRootBlock && block.getRootBlock();

  Blockly.Events.setGroup(true);

  let result = this.getOrderedTopBlockColumns();
  let columns = result.cols;
  let cursorX = 48;
  let maxWidths = result.maxWidths;

  for (const column of columns) {
    let cursorY = 64;
    let maxWidth = 0;

    // 框和独立积木在同一列里按现在的上下顺序一起摞。先框后积木（或反过来）分两遍
    // 摆，会把夹在中间的东西挪到列的另一头，框就「飘」到别处、原位留一片空白。
    // 先把纵坐标都记下来再动，摆的过程中位置会变。
    const entries = [];
    for (const block of column.blocks) {
      entries.push({block: block, y: block.getRelativeToSurfaceXY().y});
    }
    for (const frame of column.frames) {
      entries.push({frame: frame, y: frame.getFrameGroupRelativeXY().y});
    }
    entries.sort((a, b) => a.y - b.y);

    for (const entry of entries) {
      if (entry.block) {
        const block = entry.block;
        let extraWidth = block === makeSpaceForBlock ? 380 : 0;
        let extraHeight = block === makeSpaceForBlock ? 480 : 72;
        let xy = block.getRelativeToSurfaceXY();
        if (cursorX - xy.x !== 0 || cursorY - xy.y !== 0) {
          block.moveBy(cursorX - xy.x, cursorY - xy.y);
        }
        let heightWidth = block.getHeightWidth();
        cursorY += heightWidth.height + extraHeight;

        let maxWidthWithComments = maxWidths[block.id] || 0;
        maxWidth = Math.max(maxWidth, Math.max(heightWidth.width + extraWidth, maxWidthWithComments));
      } else {
        const frame = entry.frame;
        let extraHeight = 72;
        let xy = frame.getFrameGroupRelativeXY();
        if (cursorX - xy.x !== 0 || cursorY - xy.y !== 0) {
          frame.moveBy(cursorX - xy.x, cursorY - xy.y);
        }
        if (frame.isCollapsed) {
          cursorY += 65 + extraHeight;
        } else {
          cursorY += frame.getHeight() + extraHeight;
        }

        let maxWidthWithComments = maxWidths[frame.id] || 0;
        maxWidth = Math.max(maxWidth, Math.max(frame.getWidth(), maxWidthWithComments));
      }
    }

    cursorX += maxWidth + 96;
  }

  let topComments = this.getTopComments();
  for (const comment of topComments) {
    if (comment.setVisible) {
      comment.setVisible(false);
      comment.needsAutoPositioning_ = true;
      comment.setVisible(true);
    }
  }

  setTimeout(() => {
    let map = this.getVariableMap();
    let vars = map.getVariablesOfType("");
    let unusedLocals = [];

    for (const row of vars) {
      if (row.isLocal) {
        let usages = map.getVariableUsesById(row.getId());
        if (!usages || usages.length === 0) {
          unusedLocals.push(row);
        }
      }
    }

    // Locate unused local lists...
    let lists = map.getVariablesOfType("list");
    let unusedLists = [];

    for (const row of lists) {
      if (row.isLocal) {
        let usages = map.getVariableUsesById(row.getId());
        if (!usages || usages.length === 0) {
          unusedLists.push(row);
        }
      }
    }
    Blockly.Events.setGroup(false);
  }, 100);

  this.setResizesEnabled(true);
};

/**
 * Split the top blocks into ordered columns
 * @param {boolean} separateOrphans true to keep all orphans separate
 * @returns {{orphans: {blocks: [Block], x: number, count: number}, cols: [Col]}} Splitted blocks.
 */
Blockly.WorkspaceSvg.prototype.getOrderedTopBlockColumns = function(separateOrphans) {
  let topBlocks = this.getTopBlocks();
  let topFrames = this.getTopFrames(true);
  let maxWidths = {};

  if (separateOrphans) {
    let topComments = this.getTopComments();

    // todo: tie comments to blocks... find widths and width of block stack row...
    for (const comment of topComments) {
      // comment.autoPosition_();
      // Hiding and showing repositions the comment right next to it's block - nice!
      if (comment.setVisible) {
        comment.setVisible(false);
        comment.needsAutoPositioning_ = true;
        comment.setVisible(true);

        // let bb = comment.block_.svgPath_.getBBox();
        let right = comment.getBoundingRectangle().bottomRight.x;

        // Get top block for stack...
        let root = comment.block_.getRootBlock();
        let left = root.getBoundingRectangle().topLeft.x;
        maxWidths[root.id] = Math.max(right - left, maxWidths[root.id] || 0);
      }
    }
  }

  // Default scratch ordering is horrid... Lets try something more clever.

  /**
   * @type {Col[]}
   */
  let cols = [];
  const TOLERANCE = 256;
  let orphans = { x: -999999, count: 0, blocks: [] };

  for (let i = 0, frame; frame = topFrames[i]; i++) {
    const xy = frame.getFrameGroupRelativeXY();

    let bestCol = null;
    let bestError = TOLERANCE;

    // Find best columns
    for (const col of cols) {
      let err = Math.abs(xy.x - col.x);
      if (err < bestError) {
        bestError = err;
        bestCol = col;
      }
    }

    if (bestCol) {
      // We found a column that we fitted into
      // re-average the columns as more items get added...
      bestCol.x = (bestCol.x * bestCol.count + xy.x) / ++bestCol.count;
      bestCol.frames.push(frame);
    } else {
      // Create a new column
      cols.push({x: xy.x, count: 1, blocks: [], frames: [frame]});
    }
  }

  for (const topBlock of topBlocks) {
    if (topBlock.hidden || topBlock.getSelfFrame()) {
      continue;
    }
    let position = topBlock.getRelativeToSurfaceXY();

    if (separateOrphans && !!topBlock.outputConnection) {
      orphans.blocks.push(topBlock);
      continue;
    }

    let bestCol = null;
    let bestError = TOLERANCE;

    // Find best columns
    for (const col of cols) {
      let err = Math.abs(position.x - col.x);
      if (err < bestError) {
        bestError = err;
        bestCol = col;
      }
    }

    if (bestCol) {
      // We found a column that we fitted into
      // re-average the columns as more items get added...
      bestCol.x = (bestCol.x * bestCol.count + position.x) / ++bestCol.count;
      bestCol.blocks.push(topBlock);
    } else {
      // Create a new column
      cols.push({x: position.x, count: 1, blocks: [topBlock], frames: []});
    }
  }


  // Sort columns, then blocks inside the columns
  cols.sort((a, b) => a.x - b.x);
  for (const col of cols) {
    col.blocks.sort((a, b) => a.getRelativeToSurfaceXY().y - b.getRelativeToSurfaceXY().y);
  }

  return { cols: cols, orphans: orphans, maxWidths: maxWidths };
};

/**
 * Show the context menu for the workspace.
 * @param {!Event} e Mouse event.
 * @private
 */
Blockly.WorkspaceSvg.prototype.showContextMenu_ = function(e) {
  if (this.options.readOnly || this.isFlyout || this.resizingFrame) {
    return;
  }
  var menuOptions = window.__XIGUA_SHORTCUT ? [Blockly.ContextMenu.showBlocks(this)] : [];
  var topBlocks = this.getTopBlocks(true);
  var topFrames = this.getTopFrames(false);
  var eventGroup = Blockly.utils.genUid();
  var ws = this;

  // Options to undo/redo previous action.
  menuOptions.push(Blockly.ContextMenu.wsUndoOption(this));
  menuOptions.push(Blockly.ContextMenu.wsRedoOption(this));

  // Option to create a frame.
  if (this.options.frames) {
    menuOptions.push(Blockly.ContextMenu.wsCreateFrameOption(this));
  }

  // Option to clean up blocks.
  if (this.scrollbar) {
    menuOptions.push(
        Blockly.ContextMenu.wsCleanupOption(this, topBlocks.concat(topFrames).length));
  }

  if (this.options.collapse) {
    var hasCollapsedBlocks = false;
    var hasExpandedBlocks = false;
    for (var i = 0; i < topBlocks.length; i++) {
      var block = topBlocks[i];
      while (block) {
        if (block.isCollapsed()) {
          hasCollapsedBlocks = true;
        } else {
          hasExpandedBlocks = true;
        }
        block = block.getNextBlock();
      }
    }

    menuOptions.push(Blockly.ContextMenu.wsCollapseOption(hasExpandedBlocks,
        topBlocks));

    menuOptions.push(Blockly.ContextMenu.wsExpandOption(hasCollapsedBlocks,
        topBlocks));
  }

  // Option to add a workspace comment.
  if (this.options.comments) {
    menuOptions.push(Blockly.ContextMenu.workspaceCommentOption(ws, e));
  }

  // Option to delete all blocks.
  // Count the number of blocks that are deletable.
  var deleteList = Blockly.WorkspaceSvg.buildDeleteList_(topBlocks);
  // Scratch-specific: don't count shadow blocks in delete count
  var deleteCount = 0;
  for (var i = 0; i < deleteList.length; i++) {
    if (!deleteList[i].isShadow() && (!deleteList[i].isInLockedFrame())) {
      deleteCount++;
    }
  }

  function deleteNext() {
    Blockly.Events.setGroup(eventGroup);
    var block = deleteList.shift();
    if (block) {
      if (block.workspace && !block.isInLockedFrame()) {
        block.dispose(false, true);
        requestAnimationFrame(deleteNext);
      } else {
        deleteNext();
      }
    }
    Blockly.Events.setGroup(false);
  }

  var deleteOption = {
    text: Blockly.utils.createMenuOptionNode(deleteCount == 1 ? Blockly.Msg.DELETE_BLOCK :
        Blockly.Msg.DELETE_X_BLOCKS.replace('%1', String(deleteCount)), '⌫', 'var(--theme-error-color)'),
    enabled: deleteCount > 0,
    separator: true,
    callback: function() {
      if (ws.currentGesture_) {
        ws.currentGesture_.cancel();
      }
      if (deleteCount < 2 ) {
        deleteNext();
      } else {
        Blockly.confirm(
            Blockly.Msg.DELETE_ALL_BLOCKS.replace('%1', String(deleteCount)),
            function(ok) {
              if (ok) {
                deleteNext();
              }
            });
      }
    }
  };
  menuOptions.push(deleteOption);

  Blockly.ContextMenu.show(e, menuOptions, this.RTL);
};

/**
 * Build a list of all deletable blocks that are reachable from the given
 * list of top blocks.
 * @param {!Array.<!Blockly.BlockSvg>} topBlocks The list of top blocks on the
 *     workspace.
 * @return {!Array.<!Blockly.BlockSvg>} A list of deletable blocks on the
 *     workspace.
 * @private
 */
Blockly.WorkspaceSvg.buildDeleteList_ = function(topBlocks) {
  var deleteList = [];
  function addDeletableBlocks(block) {
    if (block.hidden) {
      return;
    }
    if (block.isDeletable()) {
      deleteList = deleteList.concat(block.getDescendants(false));
    } else {
      var children = block.getChildren();
      for (var i = 0; i < children.length; i++) {
        addDeletableBlocks(children[i]);
      }
    }
  }
  for (var i = 0; i < topBlocks.length; i++) {
    addDeletableBlocks(topBlocks[i]);
  }
  return deleteList;
};

/**
 * Modify the block tree on the existing toolbox.
 * @param {Node|string} tree DOM tree of blocks, or text representation of same.
 */
Blockly.WorkspaceSvg.prototype.updateToolbox = function(tree) {
  tree = Blockly.Options.parseToolboxTree(tree);
  if (!tree) {
    if (this.options.languageTree) {
      throw 'Can\'t nullify an existing toolbox.';
    }
    return;  // No change (null to null).
  }
  if (!this.options.languageTree) {
    throw 'Existing toolbox is null.  Can\'t create new toolbox.';
  }
  if (tree.getElementsByTagName('category').length) {
    if (!this.toolbox_) {
      throw 'Existing toolbox has no categories.  Can\'t change mode.';
    }
    this.options.languageTree = tree;
    this.toolbox_.populate_(tree);
    this.toolbox_.position();
  } else {
    if (!this.flyout_) {
      throw 'Existing toolbox has categories.  Can\'t change mode.';
    }
    this.options.languageTree = tree;
    this.flyout_.show(tree.childNodes);
  }
};

/**
 * Mark this workspace as the currently focused main workspace.
 */
Blockly.WorkspaceSvg.prototype.markFocused = function() {
  if (this.options.parentWorkspace) {
    this.options.parentWorkspace.markFocused();
  } else {
    Blockly.mainWorkspace = this;
    /*
     * Which workspace the keyboard is talking to.
     *
     * Blockly.mainWorkspace means "the workspace last touched", and in an
     * editor whose palette is a window of its own that is the palette as soon
     * as a block is dragged out of it -- so Ctrl+Z after dragging a block out
     * undid nothing, because it was asking the palette to undo, and the
     * palette has no scripts.  A palette holds nobody's work, so it never
     * becomes the workspace the keyboard acts on.
     */
    if (!this.options.paletteMode) {
      Blockly.editWorkspace = this;
    }
    // We call e.preventDefault in many event handlers which means we
    // need to explicitly grab focus (e.g from a textarea) because
    // the browser will not do it for us.  How to do this is browser dependant.
    this.setBrowserFocus();
  }
};

/**
 * Set the workspace to have focus in the browser.
 * @private
 */
Blockly.WorkspaceSvg.prototype.setBrowserFocus = function() {
  /*
   * 积木里那个正在用的输入框不让。
   *
   * 就地改字段时输入框长在积木自己的 SVG 里（showInlineEditor_）。手势一开始就抢焦点
   * 的话，点进那一格的同一下就把它顶出去了。它本来就在这个工作区里，焦点已经到位。
   */
  var inline = Blockly.FieldTextInput.inlineField_;
  if (inline && inline.inlineInput_ &&
      inline.sourceBlock_ && inline.sourceBlock_.workspace === this &&
      document.activeElement === inline.inlineInput_) {
    return;
  }
  // Blur whatever was focused since explcitly grabbing focus below does not
  // work in Edge.
  if (document.activeElement) {
    document.activeElement.blur();
  }
  try {
    // Focus the workspace SVG - this is for Chrome and Firefox.
    this.getParentSvg().focus();
  }  catch (e) {
    // IE and Edge do not support focus on SVG elements. When that fails
    // above, get the injectionDiv (the workspace's parent) and focus that
    // instead.  This doesn't work in Chrome.
    try {
      // In IE11, use setActive (which is IE only) so the page doesn't scroll
      // to the workspace gaining focus.
      this.getParentSvg().parentNode.setActive();
    } catch (e) {
      // setActive support was discontinued in Edge so when that fails, call
      // focus instead.
      this.getParentSvg().parentNode.focus();
    }
  }
};

/**
 * Zooming the blocks centered in (x, y) coordinate with zooming in or out.
 * @param {number} x X coordinate of center.
 * @param {number} y Y coordinate of center.
 * @param {number} amount Amount of zooming
 *                        (negative zooms out and positive zooms in).
 */
Blockly.WorkspaceSvg.prototype.zoom = function(x, y, amount) {
  var speed = this.options.zoomOptions.scaleSpeed;
  var metrics = this.getMetrics();
  // Scale factor.
  var scaleChange = Math.pow(speed, amount);
  // Clamp scale within valid range.
  var newScale = this.scale * scaleChange;
  if (newScale > this.options.zoomOptions.maxScale) {
    scaleChange = this.options.zoomOptions.maxScale / this.scale;
    newScale = this.scale * scaleChange;
  } else if (newScale < this.options.zoomOptions.minScale) {
    scaleChange = this.options.zoomOptions.minScale / this.scale;
    newScale = this.scale * scaleChange;
  }
  if (this.scale == newScale) {
    return;  // No change in zoom.
  }
  if (this.scrollbar) {
    // The canvas maps a workspace point p to p * scale + translation, so
    // holding (x, y) still while the scale changes moves the translation by
    // (x - translation) * (1 - scaleChange).  This used to be read off the
    // canvas' CTM, but the canvas is not in the main SVG while the zoom is
    // previewed on the drag surface, so the arithmetic is done directly.
    var translationX = this.scrollX + metrics.absoluteLeft;
    var translationY = this.scrollY + metrics.absoluteTop;
    this.scrollX = translationX + (x - translationX) * (1 - scaleChange) -
        metrics.absoluteLeft;
    this.scrollY = translationY + (y - translationY) * (1 - scaleChange) -
        metrics.absoluteTop;
  }
  if (this.beginZoomPreview_()) {
    // Previewing: the model moves, the compositor shows it, and the canvas
    // transform is left alone until the gesture settles.
    this.scale = newScale;
    this.updateZoomPreview_();
  } else {
    this.setScale(newScale);
  }
  // Hide the WidgetDiv without animation (zoom makes field out of place with div)
  Blockly.WidgetDiv.hide(true);
  Blockly.DropDownDiv.hideWithoutAnimation();
  Blockly.ColorSelector.hide();
};

/**
 * 双指捏合：按住一点缩放，同时跟着两指中心平移。
 *
 * 跟 zoom() 的差别在于「量」怎么给。zoom() 收的是滚轮那种档位数，内部再拿
 * `Math.pow(scaleSpeed, amount)` 换成倍数 —— 捏合手里现成就有倍数（两指距离之
 * 比），绕一圈换算回去既别扭又不准。这里直接收倍数。
 *
 * 缩放和平移必须在同一步里做完，不能拆成 setScale + scroll 两次：拆开的话中间
 * 会多出一帧，画面先跳一下再回来，捏合就是一路在抖。
 *
 * 锚点数学和 zoom() 里那段一样：画布把工作区坐标 p 映射到 p * scale + 平移量，
 * 要让屏幕上的 (x, y) 在缩放前后待在原地，平移量就得挪
 * (x - 平移量) * (1 - 倍数)。dx/dy 是两指中心这一帧移动了多少，直接叠上去。
 *
 * @param {number} x 锚点的 X（相对于注入点，不是页面）。
 * @param {number} y 锚点的 Y。
 * @param {number} factor 这一帧的缩放倍数，1 表示不变。
 * @param {number} dx 两指中心这一帧的水平位移，像素。
 * @param {number} dy 两指中心这一帧的垂直位移，像素。
 */
Blockly.WorkspaceSvg.prototype.pinch = function(x, y, factor, dx, dy) {
  if (!this.scrollbar) {
    return;
  }
  var opts = this.options.zoomOptions;
  var scaleChange = factor;
  var newScale = this.scale * scaleChange;
  // 夹在允许的范围里。夹住之后倍数要跟着改，否则锚点会算错、画面往一边滑。
  if (opts) {
    if (newScale > opts.maxScale) {
      scaleChange = opts.maxScale / this.scale;
      newScale = opts.maxScale;
    } else if (newScale < opts.minScale) {
      scaleChange = opts.minScale / this.scale;
      newScale = opts.minScale;
    }
  }
  var metrics = this.getMetrics();
  var translationX = this.scrollX + metrics.absoluteLeft;
  var translationY = this.scrollY + metrics.absoluteTop;
  this.scrollX = translationX + (x - translationX) * (1 - scaleChange) -
      metrics.absoluteLeft + (dx || 0);
  this.scrollY = translationY + (y - translationY) * (1 - scaleChange) -
      metrics.absoluteTop + (dy || 0);
  this.scale = newScale;
  // setScale 会照着 scrollX/scrollY 重画，缩放和平移一起落地。
  this.setScale(newScale);
  // 缩放会把这些浮层留在错位的地方。
  Blockly.WidgetDiv.hide(true);
  Blockly.DropDownDiv.hideWithoutAnimation();
  if (Blockly.ColorSelector) {
    Blockly.ColorSelector.hide();
  }
};

/**
 * Zooming the blocks centered in the center of view with zooming in or out.
 * @param {number} type Type of zooming (-1 zooming out and 1 zooming in).
 */
Blockly.WorkspaceSvg.prototype.zoomCenter = function(type) {
  var metrics = this.getMetrics();
  var x = metrics.viewWidth / 2;
  var y = metrics.viewHeight / 2;
  this.zoom(x, y, type);
};

/**
 * Zoom the blocks to fit in the workspace if possible.
 */
Blockly.WorkspaceSvg.prototype.zoomToFit = function() {
  var metrics = this.getMetrics();
  var blocksBox = this.getBlocksBoundingBox();
  var blocksWidth = blocksBox.width;
  var blocksHeight = blocksBox.height;
  if (!blocksWidth) {
    return;  // Prevents zooming to infinity.
  }
  var workspaceWidth = metrics.viewWidth;
  var workspaceHeight = metrics.viewHeight;
  if (this.flyout_) {
    workspaceWidth -= this.flyout_.width_;
  }
  if (!this.scrollbar) {
    // Origin point of 0,0 is fixed, blocks will not scroll to center.
    blocksWidth += metrics.contentLeft;
    blocksHeight += metrics.contentTop;
  }
  var ratioX = workspaceWidth / blocksWidth;
  var ratioY = workspaceHeight / blocksHeight;
  this.setScale(Math.min(ratioX, ratioY));
  this.scrollCenter();
};

/**
 * Center the workspace.
 */
Blockly.WorkspaceSvg.prototype.scrollCenter = function() {
  if (!this.scrollbar) {
    // Can't center a non-scrolling workspace.
    console.warn('Tried to scroll a non-scrollable workspace.');
    return;
  }
  // Hide the WidgetDiv without animation (zoom makes field out of place with div)
  Blockly.WidgetDiv.hide(true);
  Blockly.DropDownDiv.hideWithoutAnimation();
  Blockly.hideChaff(false);
  var metrics = this.getMetrics();
  var x = (metrics.contentWidth - metrics.viewWidth) / 2;
  if (this.flyout_) {
    x -= this.flyout_.width_ / 2;
  }
  var y = (metrics.contentHeight - metrics.viewHeight) / 2;
  this.scrollbar.set(x, y);
};

/**
 * Scroll the workspace to center on the given block.
 * @param {?string} id ID of block center on.
 * @public
 */
Blockly.WorkspaceSvg.prototype.centerOnBlock = function(id) {
  if (!this.scrollbar) {
    console.warn('Tried to scroll a non-scrollable workspace.');
    return;
  }

  var block = this.getBlockById(id);
  if (!block) {
    return;
  }

  // XY is in workspace coordinates.
  var xy = block.getRelativeToSurfaceXY();
  // Height/width is in workspace units.
  var heightWidth = block.getHeightWidth();

  // Find the enter of the block in workspace units.
  var blockCenterY = xy.y + heightWidth.height / 2;

  // In RTL the block's position is the top right of the block, not top left.
  var multiplier = this.RTL ? -1 : 1;
  var blockCenterX = xy.x + (multiplier * heightWidth.width / 2);

  // Workspace scale, used to convert from workspace coordinates to pixels.
  var scale = this.scale;

  // Center in pixels.  0, 0 is at the workspace origin.  These numbers may
  // be negative.
  var pixelX = blockCenterX * scale;
  var pixelY = blockCenterY * scale;

  var metrics = this.getMetrics();

  // Scrolling to here would put the block in the top-left corner of the
  // visible workspace.
  var scrollToBlockX = pixelX - metrics.contentLeft;
  var scrollToBlockY = pixelY - metrics.contentTop;

  // viewHeight and viewWidth are in pixels.
  var halfViewWidth = metrics.viewWidth / 2;
  var halfViewHeight = metrics.viewHeight / 2;

  // Put the block in the center of the visible workspace instead.
  var scrollToCenterX = scrollToBlockX - halfViewWidth;
  var scrollToCenterY = scrollToBlockY - halfViewHeight;

  Blockly.hideChaff();
  this.scrollbar.set(scrollToCenterX, scrollToCenterY);
};

/**
 * 滚动到注释的中心位置
 * @param {number} offsetX x位置上相对于视图相应比例的偏移量
 * @param {number} offsetY y位置上相对于视图相应比例的偏移量
 * @public
 */
Blockly.WorkspaceSvg.prototype.centerOnFirstComment = function(offsetX, offsetY) {
  offsetX = offsetX || 0;
  offsetY = offsetY || 0;
  if (!this.scrollbar) {
    console.warn('Tried to scroll a non-scrollable workspace.');
    return;
  }

  var comment;
  var loopFlag = true;
  var comments = this.getTopComments(true/* sort */);

  while (loopFlag) {
    comment = comments.shift();
    if (!comment) {
      return;
    }

    if (!comment.block_ || !comment.block_.hidden) {
      loopFlag = false;
    }
  }
  // XY is in workspace coordinates.
  var xy = comment instanceof Blockly.ScratchBlockComment ? comment.getXY() : comment.getRelativeToSurfaceXY();
  // Height/width is in workspace units.
  var heightWidth = comment.getHeightWidth();
  // Find the enter of the block in workspace units.
  var blockCenterY = xy.y + heightWidth.height / 2;
  // In RTL the block's position is the top right of the block, not top left.
  var multiplier = this.RTL ? -1 : 1;
  var blockCenterX = xy.x + (multiplier * heightWidth.width / 2);
  // Workspace scale, used to convert from workspace coordinates to pixels.
  var scale = this.scale;// Center in pixels.  0, 0 is at the workspace origin.  These numbers may
  // be negative.
  var pixelX = blockCenterX * scale;
  var pixelY = blockCenterY * scale;

  var metrics = this.getMetrics();

  // Scrolling to here would put the block in the top-left corner of the
  // visible workspace.
  var scrollToBlockX = pixelX - metrics.contentLeft;
  var scrollToBlockY = pixelY - metrics.contentTop;

  // viewHeight and viewWidth are in pixels.
  var halfViewWidth = metrics.viewWidth / 2 + metrics.viewWidth * offsetX;
  var halfViewHeight = metrics.viewHeight / 2 + metrics.viewHeight * offsetY;

  // Put the block in the center of the visible workspace instead.
  var scrollToCenterX = scrollToBlockX - halfViewWidth;
  var scrollToCenterY = scrollToBlockY - halfViewHeight;

  Blockly.hideChaff();
  this.scrollbar.set(scrollToCenterX, scrollToCenterY);

};
/**
 * Set the workspace's zoom factor.
 * @param {number} newScale Zoom factor.
 */
/**
 * Push the current zoom to each frame's --scale custom property.
 *
 * The frame title and resize handles counter-scale through this variable.  It
 * used to be set on the block canvas, but a custom property invalidates the
 * style of every descendant, so on a large project that cost ~15ms of style
 * recalculation on every zoom frame for a variable only frames read.
 * @private
 */
Blockly.WorkspaceSvg.prototype.updateFrameScale_ = function() {
  var frames = this.getAllFrames ? this.getAllFrames() : null;
  if (!frames) {
    return;
  }
  for (var i = 0; i < frames.length; i++) {
    var root = frames[i].getSvgRoot && frames[i].getSvgRoot();
    if (root) {
      root.style.setProperty('--scale', this.scale);
    }
  }
};

/**
 * Set the workspace scale.
 * @param {number} newScale New scale.
 * @param {boolean=} opt_preserveOtherEditors Keep active text editors in other
 *     workspaces when the palette automatically follows the interface size.
 */
Blockly.WorkspaceSvg.prototype.setScale = function(newScale, opt_preserveOtherEditors) {
  // The reset button and pinching set the scale outright; a preview left running
  // would commit the scale it was showing half a second later.
  if (this.zoomPreviewActive_) {
    this.commitZoomPreview_();
  }
  if (this.options.zoomOptions.maxScale &&
      newScale > this.options.zoomOptions.maxScale) {
    newScale = this.options.zoomOptions.maxScale;
  } else if (this.options.zoomOptions.minScale &&
      newScale < this.options.zoomOptions.minScale) {
    newScale = this.options.zoomOptions.minScale;
  }
  this.scale = newScale;
  this.updateFrameScale_();
  if (goog.userAgent.SAFARI) {
    this.getAllFrames().forEach(frame => {
      frame.foreignObject_.setAttribute("width", frame.getWidth() * this.scale);
      if (frame.rerenderId) {
        cancelAnimationFrame(frame.rerenderId);
        frame.rerenderId = null;
      }
      // 强制重绘
      frame.rerenderId = window.requestAnimationFrame(function() {
        frame.foreignObject_.style.setProperty('display', 'none');
        window.requestAnimationFrame(function() {
          frame.foreignObject_.style.removeProperty('display');
        });
      });
    });
  }
  if (this.grid_) {
    this.grid_.update(this.scale);
  }
  if (this.scrollbar) {
    this.scrollbar.resize();
  } else {
    this.translate(this.scrollX, this.scrollY);
  }
  // 移动端软键盘会改变界面高度，积木栏随之自动调整比例。
  // 这不是用户缩放主工作区，不能因此关闭另一个工作区正在编辑的输入框（GANDI-898）。
  var keepEditor = false;
  if (opt_preserveOtherEditors) {
    var workspace = this;
    var isOtherWorkspace = function(owner) {
      var ws = owner && owner.sourceBlock_ && owner.sourceBlock_.workspace;
      if (!ws || ws === workspace || (ws.options && ws.options.parentWorkspace) === workspace) {
        return false;
      }
      var flyout = workspace.flyout_ || (workspace.getToolbox && workspace.getToolbox() &&
          workspace.getToolbox().flyout_);
      return !flyout || flyout.workspace_ !== ws;
    };
    var widgetOwner = Blockly.WidgetDiv.owner_;
    var dropdownOwner = Blockly.DropDownDiv.owner_;
    var active = document.activeElement;
    var dropdownEditing = dropdownOwner && active &&
        (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA') &&
        Blockly.DropDownDiv.DIV_ && Blockly.DropDownDiv.DIV_.contains(active);
    if ((widgetOwner && Blockly.FieldTextInput &&
        widgetOwner instanceof Blockly.FieldTextInput && isOtherWorkspace(widgetOwner)) ||
        (dropdownEditing && isOtherWorkspace(dropdownOwner))) {
      keepEditor = true;
    }
  }
  if (keepEditor) {
    Blockly.Tooltip.hide();
    if (Blockly.WidgetDiv.isVisible()) {
      Blockly.WidgetDiv.repositionForWindowResize();
    }
    if (dropdownEditing) {
      Blockly.DropDownDiv.repositionForWindowResize();
    }
  } else {
    Blockly.hideChaff(false);
  }
  if (this.flyout_) {
    // No toolbox, resize flyout.
    this.flyout_.reflow();
  }
  this.queueIntersectionCheck();
};

/**
 * Scroll the workspace by a specified amount, keeping in the bounds.
 * Be sure to set this.startDragMetrics with cached metrics before calling.
 * @param {number} x Target X to scroll to
 * @param {number} y Target Y to scroll to
 */
Blockly.WorkspaceSvg.prototype.scroll = function(x, y) {
  var metrics = this.startDragMetrics; // Cached values
  x = Math.min(x, -metrics.contentLeft);
  y = Math.min(y, -metrics.contentTop);
  x = Math.max(x, metrics.viewWidth - metrics.contentLeft -
               metrics.contentWidth);
  y = Math.max(y, metrics.viewHeight - metrics.contentTop -
               metrics.contentHeight);
  // When the workspace starts scrolling, hide the WidgetDiv without animation.
  // This is to prevent a dispoal animation from happening in the wrong location.
  Blockly.WidgetDiv.hide(true);
  Blockly.DropDownDiv.hideWithoutAnimation();
  // Move the scrollbars and the page will scroll automatically.
  this.scrollbar.set(-x - metrics.contentLeft, -y - metrics.contentTop);
};

/**
 * Update the workspace's stack glow radius to be proportional to scale.
 * Ensures that stack glows always appear to be a fixed size.
 */
Blockly.WorkspaceSvg.prototype.updateStackGlowScale_ = function() {
  // No such def in the flyout workspace.
  if (this.options.stackGlowBlur) {
    this.options.stackGlowBlur.setAttribute('stdDeviation',
        Blockly.Colours.stackGlowSize / this.scale);
  }
};

/**
 * Get the dimensions of the given workspace component, in pixels.
 * @param {Blockly.Toolbox|Blockly.Flyout} elem The element to get the
 *     dimensions of, or null.  It should be a toolbox or flyout, and should
 *     implement getWidth() and getHeight().
 * @return {!Object} An object containing width and height attributes, which
 *     will both be zero if elem did not exist.
 * @private
 */
Blockly.WorkspaceSvg.getDimensionsPx_ = function(elem) {
  var width = 0;
  var height = 0;
  if (elem) {
    width = elem.getWidth();
    height = elem.getHeight();
  }
  return {
    width: width,
    height: height
  };
};

/**
 * Get the content dimensions of the given workspace, taking into account
 * whether or not it is scrollable and what size the workspace div is on screen.
 * @param {!Blockly.WorkspaceSvg} ws The workspace to measure.
 * @param {!Object} svgSize An object containing height and width attributes in
 *     CSS pixels.  Together they specify the size of the visible workspace, not
 *     including areas covered up by the toolbox.
 * @return {!Object} The dimensions of the contents of the given workspace, as
 *     an object containing at least
 *     - height and width in pixels
 *     - left and top in pixels relative to the workspace origin.
 * @private
 */
Blockly.WorkspaceSvg.getContentDimensions_ = function(ws, svgSize) {
  if (ws.scrollbar) {
    return Blockly.WorkspaceSvg.getContentDimensionsBounded_(ws, svgSize);
  } else {
    return Blockly.WorkspaceSvg.getContentDimensionsExact_(ws);
  }
};

/**
 * Get the bounding box for all workspace contents, in pixels.
 * @param {!Blockly.WorkspaceSvg} ws The workspace to inspect.
 * @return {!Object} The dimensions of the contents of the given workspace, as
 *     an object containing
 *     - height and width in pixels
 *     - left, right, top and bottom in pixels relative to the workspace origin.
 * @private
 */
Blockly.WorkspaceSvg.getContentDimensionsExact_ = function(ws) {
  // Block bounding box is in workspace coordinates.
  var blockBox = ws.getBlocksBoundingBox();
  var scale = ws.scale;

  // Convert to pixels.
  var width = blockBox.width * scale;
  var height = blockBox.height * scale;
  var left = blockBox.x * scale;
  var top = blockBox.y * scale;

  return {
    left: left,
    top: top,
    right: left + width,
    bottom: top + height,
    width: width,
    height: height
  };
};

/**
 * Calculate the size of a scrollable workspace, which should include room for a
 * half screen border around the workspace contents.
 * @param {!Blockly.WorkspaceSvg} ws The workspace to measure.
 * @param {!Object} svgSize An object containing height and width attributes in
 *     CSS pixels.  Together they specify the size of the visible workspace, not
 *     including areas covered up by the toolbox.
 * @return {!Object} The dimensions of the contents of the given workspace, as
 *     an object containing
 *     - height and width in pixels
 *     - left and top in pixels relative to the workspace origin.
 * @private
 */
Blockly.WorkspaceSvg.getContentDimensionsBounded_ = function(ws, svgSize) {
  var content = Blockly.WorkspaceSvg.getContentDimensionsExact_(ws);

  // View height and width are both in pixels, and are the same as the SVG size.
  var viewWidth = svgSize.width;
  var viewHeight = svgSize.height;
  var halfWidth = viewWidth / 2;
  var halfHeight = viewHeight / 2;

  // Add a border around the content that is at least half a screenful wide.
  // Ensure border is wide enough that blocks can scroll over entire screen.
  var left = Math.min(content.left - halfWidth, content.right - viewWidth);
  var right = Math.max(content.right + halfWidth, content.left + viewWidth);

  var top = Math.min(content.top - halfHeight, content.bottom - viewHeight);
  var bottom = Math.max(content.bottom + halfHeight, content.top + viewHeight);

  var dimensions = {
    left: left,
    top: top,
    height: bottom - top,
    width: right - left
  };
  return dimensions;
};

/**
 * Return an object with all the metrics required to size scrollbars for a
 * top level workspace.  The following properties are computed:
 * Coordinate system: pixel coordinates.
 * .viewHeight: Height of the visible rectangle,
 * .viewWidth: Width of the visible rectangle,
 * .contentHeight: Height of the contents,
 * .contentWidth: Width of the content,
 * .viewTop: Offset of top edge of visible rectangle from parent,
 * .viewLeft: Offset of left edge of visible rectangle from parent,
 * .contentTop: Offset of the top-most content from the y=0 coordinate,
 * .contentLeft: Offset of the left-most content from the x=0 coordinate.
 * .absoluteTop: Top-edge of view.
 * .absoluteLeft: Left-edge of view.
 * .toolboxWidth: Width of toolbox, if it exists.  Otherwise zero.
 * .toolboxHeight: Height of toolbox, if it exists.  Otherwise zero.
 * .flyoutWidth: Width of the flyout if it is always open.  Otherwise zero.
 * .flyoutHeight: Height of flyout if it is always open.  Otherwise zero.
 * .toolboxPosition: Top, bottom, left or right.
 * @return {!Object} Contains size and position metrics of a top level
 *   workspace.
 * @private
 * @this Blockly.WorkspaceSvg
 */
Blockly.WorkspaceSvg.getTopLevelWorkspaceMetrics_ = function() {

  var toolboxDimensions =
      Blockly.WorkspaceSvg.getDimensionsPx_(this.toolbox_);
  var flyoutDimensions =
      Blockly.WorkspaceSvg.getDimensionsPx_(this.flyout_);

  // Contains height and width in CSS pixels.
  // svgSize is equivalent to the size of the injectionDiv at this point.
  var svgSize = Blockly.svgSize(this.getParentSvg());
  if (this.toolbox_) {
    if (this.toolboxPosition == Blockly.TOOLBOX_AT_TOP ||
        this.toolboxPosition == Blockly.TOOLBOX_AT_BOTTOM) {
      svgSize.height -= toolboxDimensions.height;
    } else if (this.toolboxPosition == Blockly.TOOLBOX_AT_LEFT ||
        this.toolboxPosition == Blockly.TOOLBOX_AT_RIGHT) {
      svgSize.width -= toolboxDimensions.width;
    }
  }

  // svgSize is now the space taken up by the Blockly workspace, not including
  // the toolbox.
  var contentDimensions =
      Blockly.WorkspaceSvg.getContentDimensions_(this, svgSize);

  var absoluteLeft = 0;
  if (this.toolbox_ && this.toolboxPosition == Blockly.TOOLBOX_AT_LEFT) {
    absoluteLeft = toolboxDimensions.width;
  }
  var absoluteTop = 0;
  if (this.toolbox_ && this.toolboxPosition == Blockly.TOOLBOX_AT_TOP) {
    absoluteTop = toolboxDimensions.height;
  }

  var metrics = {
    contentHeight: contentDimensions.height,
    contentWidth: contentDimensions.width,
    contentTop: contentDimensions.top,
    contentLeft: contentDimensions.left,

    viewHeight: svgSize.height,
    viewWidth: svgSize.width,
    viewTop: -this.scrollY,   // Must be in pixels, somehow.
    viewLeft: -this.scrollX,  // Must be in pixels, somehow.

    absoluteTop: absoluteTop,
    absoluteLeft: absoluteLeft,

    toolboxWidth: toolboxDimensions.width,
    toolboxHeight: toolboxDimensions.height,

    flyoutWidth: flyoutDimensions.width,
    flyoutHeight: flyoutDimensions.height,

    toolboxPosition: this.toolboxPosition
  };
  return metrics;
};

/**
 * Sets the X/Y translations of a top level workspace to match the scrollbars.
 * @param {!Object} xyRatio Contains an x and/or y property which is a float
 *     between 0 and 1 specifying the degree of scrolling.
 * @private
 * @this Blockly.WorkspaceSvg
 */
Blockly.WorkspaceSvg.setTopLevelWorkspaceMetrics_ = function(xyRatio) {
  if (!this.scrollbar) {
    throw 'Attempt to set top level workspace scroll without scrollbars.';
  }
  var metrics = this.getMetrics();
  if ((typeof xyRatio.x == 'number')) {
    this.scrollX = -metrics.contentWidth * xyRatio.x - metrics.contentLeft;
  }
  if ((typeof xyRatio.y == 'number')) {
    this.scrollY = -metrics.contentHeight * xyRatio.y - metrics.contentTop;
  }
  var x = this.scrollX + metrics.absoluteLeft;
  var y = this.scrollY + metrics.absoluteTop;
  this.translate(x, y);
  if (this.grid_) {
    this.grid_.moveTo(x, y);
  }
};

/**
 * Update whether this workspace has readonly enabled.
 * @param {boolean} enabled Whether readonly should be enabled.
 */
Blockly.WorkspaceSvg.prototype.setReadonlyEnabled = function(enabled) {
  this.readonlyEnabled = enabled;
  // Not the first injectionDiv in the document: with more than one
  // workspace on the page that is somebody else's.
  var rootNode = this.getInjectionDiv();
  if(enabled) {
    rootNode.classList.add('blocklyReadonly');
  } else {
    rootNode.classList.remove('blocklyReadonly');
  }
};

/**
 * Update whether resizing a frame in the workspace.
 * If true, other frames should not respond to mouse events.
 * @param {boolean} visible Whether resizing a frame.
 */
Blockly.Workspace.prototype.setResizingFrame = function(visible) {
  this.resizingFrame = visible;

  if(visible) {
    this.svgGroup_.classList.add('resizingFrame');
  } else {
    this.svgGroup_.classList.remove('resizingFrame');
  }
};

/**
 * Update whether the workspace was dragging blocks.
 * @param {boolean} visible Whether dragging blocks.
 */
Blockly.Workspace.prototype.setDraggingBlock = function(visible) {
  this.draggingBlocks_ = visible;
  if(visible) {
    this.svgGroup_.classList.add('draggingBlocks');
  } else {
    this.svgGroup_.classList.remove('draggingBlocks');
  }
};

/**
 * Update whether the workspace was waiting to create a frame.
 * @param {boolean} visible Whether waiting should be enabled.
 */
Blockly.Workspace.prototype.setWaitingCreateFrameEnabled = function(visible) {
  if (visible !== this.waitingCreateFrame) {
    this.waitingCreateFrame = visible;
    if(visible) {
      this.svgGroup_.classList.add('waitingCreateFrame');
    } else {
      this.svgGroup_.classList.remove('waitingCreateFrame');
    }
  }
};

/**
 * Update whether this workspace has resizes enabled.
 * If enabled, workspace will resize when appropriate.
 * If disabled, workspace will not resize until re-enabled.
 * Use to avoid resizing during a batch operation, for performance.
 * @param {boolean} enabled Whether resizes should be enabled.
 */
Blockly.WorkspaceSvg.prototype.setResizesEnabled = function(enabled) {
  var reenabled = (!this.resizesEnabled_ && enabled);
  this.resizesEnabled_ = enabled;
  if (reenabled) {
    // Newly enabled.  Trigger a resize.
    this.resizeContents();
  }
};

/**
 * Update whether this workspace has toolbox refreshes enabled.
 * If enabled, the toolbox will refresh when appropriate.
 * If disabled, workspace will not refresh until re-enabled.
 * Use to avoid refreshing during a batch operation, for performance.
 * @param {boolean} enabled Whether refreshes should be enabled.
 */
Blockly.WorkspaceSvg.prototype.setToolboxRefreshEnabled = function(enabled) {
  var reenabled = (!this.toolboxRefreshEnabled_ && enabled);
  this.toolboxRefreshEnabled_ = enabled;
  if (reenabled) {
    // Newly enabled.  Trigger a refresh.
    this.refreshToolboxSelection_();
  }
};


/**
 * Dispose of all blocks in workspace, with an optimization to prevent resizes.
 */
Blockly.WorkspaceSvg.prototype.clear = function() {
  this.setResizesEnabled(false);
  Blockly.WorkspaceSvg.superClass_.clear.call(this);
  this.setResizesEnabled(true);
  // The labels are drawn on a canvas of their own rather than in the SVG, and
  // a canvas keeps whatever was last painted on it: emptying the workspace has
  // to empty that too, or the words of the blocks that were here stay floating
  // over the blocks that come next.
  if (this.textLayer) {
    this.textLayer.invalidate();
    this.textLayer.scheduleDraw();
  }
};

/**
 * Register a callback function associated with a given key, for clicks on
 * buttons and labels in the flyout.
 * For instance, a button specified by the XML
 * <button text="create variable" callbackKey="CREATE_VARIABLE"></button>
 * should be matched by a call to
 * registerButtonCallback("CREATE_VARIABLE", yourCallbackFunction).
 * @param {string} key The name to use to look up this function.
 * @param {function(!Blockly.FlyoutButton)} func The function to call when the
 *     given button is clicked.
 */
Blockly.WorkspaceSvg.prototype.registerButtonCallback = function(key, func) {
  goog.asserts.assert((typeof func == 'function'),
      'Button callbacks must be functions.');
  this.flyoutButtonCallbacks_[key] = func;
};

/**
 * Get the callback function associated with a given key, for clicks on buttons
 * and labels in the flyout.
 * @param {string} key The name to use to look up the function.
 * @return {?function(!Blockly.FlyoutButton)} The function corresponding to the
 *     given key for this workspace; null if no callback is registered.
 */
Blockly.WorkspaceSvg.prototype.getButtonCallback = function(key) {
  var result = this.flyoutButtonCallbacks_[key];
  return result ? result : null;
};

/**
 * Remove a callback for a click on a button in the flyout.
 * @param {string} key The name associated with the callback function.
 */
Blockly.WorkspaceSvg.prototype.removeButtonCallback = function(key) {
  this.flyoutButtonCallbacks_[key] = null;
};

/**
 * Register a callback function associated with a given key, for populating
 * custom toolbox categories in this workspace.  See the variable and procedure
 * categories as an example.
 * @param {string} key The name to use to look up this function.
 * @param {function(!Blockly.Workspace):!Array.<!Element>} func The function to
 *     call when the given toolbox category is opened.
 */
Blockly.WorkspaceSvg.prototype.registerToolboxCategoryCallback = function(key,
    func) {
  goog.asserts.assert((typeof func == 'function'),
      'Toolbox category callbacks must be functions.');
  this.toolboxCategoryCallbacks_[key] = func;
};

/**
 * Get the callback function associated with a given key, for populating
 * custom toolbox categories in this workspace.
 * @param {string} key The name to use to look up the function.
 * @return {?function(!Blockly.Workspace):!Array.<!Element>} The function
 *     corresponding to the given key for this workspace, or null if no function
 *     is registered.
 */
Blockly.WorkspaceSvg.prototype.getToolboxCategoryCallback = function(key) {
  var result = this.toolboxCategoryCallbacks_[key];
  return result ? result : null;
};

/**
 * Remove a callback for a click on a custom category's name in the toolbox.
 * @param {string} key The name associated with the callback function.
 */
Blockly.WorkspaceSvg.prototype.removeToolboxCategoryCallback = function(key) {
  this.toolboxCategoryCallbacks_[key] = null;
};

/**
 * Look up the gesture that is tracking this touch stream on this workspace.
 * May create a new gesture.
 * @param {!Event} e Mouse event or touch event
 * @return {Blockly.Gesture} The gesture that is tracking this touch stream,
 *     or null if no valid gesture exists.
 * @package
 */
Blockly.WorkspaceSvg.prototype.getGesture = function(e) {
  var isStart = (e.type == 'mousedown' || e.type == 'touchstart');

  if (isStart) {
    // Wheel scrolling and zooming park the canvas on the drag surface and hold
    // it for a moment after the last event.  That surface has
    // pointer-events: none, so while it is held the blocks are not where hit
    // testing looks for them: a press lands on the background instead, and the
    // gesture it creates never starts.  A press means interaction, so give the
    // canvas back before working out what was pressed.
    this.releaseHeldDragSurface_();
  }

  var startKey = e.blocklyRawEvent_ !== undefined ? e.blocklyRawEvent_ : e;
  var gesture = this.currentGesture_;
  if (gesture) {
    if (isStart && gesture.hasStarted()) {
      // That's funny.  We must have missed a mouse up.
      // Cancel it, rather than try to retrieve all of the state we need.
      gesture.cancel();
      /*
       * 兜底：cancel 没能把它清掉的话，这里强行清。
       *
       * 一个清不掉的手势会让这个工作区**永远**收不到新的手势 —— 每次按下都走到这一
       * 支、cancel 又不生效，于是点击不发光、不运行、拖也拖不动，只能刷新。宁可丢掉
       * 这一次按下，也不能把工作区一直锁死。
       */
      if (this.currentGesture_ === gesture) {
        this.currentGesture_ = null;
      }
      // 这次按下已经用来结束上一个手势（例如右键「复制」后左键落块）。记下这次事件，
      // 防止同一个 mousedown 继续冒泡到父积木或工作区背景时，因为 currentGesture_
      // 已被清空而凭空起一个新的积木/工作区拖动手势。
      this.cancelledStartEvent_ = startKey;
      return null;
    }
    // 触摸事件每经过一个监听器就换一个替身对象，直接比对象会把同一次按下认成
    // 两次。带着来源标记的就比来源；鼠标事件没有这个字段，照旧比对象本身。
    var sameEvent = gesture.mostRecentEvent_ === e ||
        (e.blocklyRawEvent_ !== undefined &&
         gesture.mostRecentEvent_ &&
         gesture.mostRecentEvent_.blocklyRawEvent_ === e.blocklyRawEvent_);
    if (isStart && !sameEvent) {
      // An unstarted gesture left over from an earlier press cannot be
      // resumed, and handing it back swallows this press and every one after
      // it -- the workspace goes dead with nothing logged.  Throw it away and
      // start again.  A gesture whose most recent event is this one is the
      // normal case: a mousedown on a block creates it, then bubbles to the
      // workspace, which asks for the same gesture again.
      gesture.dispose();
      this.currentGesture_ = null;
    } else {
      return gesture;
    }
  }

  // No gesture existed on this workspace, but this looks like the start of a
  // new gesture.
  if (isStart) {
    if (this.cancelledStartEvent_ === startKey) {
      return null;
    }
    this.cancelledStartEvent_ = null;
    this.currentGesture_ = new Blockly.Gesture(e, this);
    return this.currentGesture_;
  }
  // No gesture existed and this event couldn't be the start of a new gesture.
  return null;
};

/**
 * Returning whether a gesture is currently present.
 * @returns {boolean} True if the gesture is currently active, false otherwise
 */
Blockly.WorkspaceSvg.prototype.hasGesture = function() {
  return this.currentGesture_ !== null;
};

/**
 * Clear the reference to the current gesture.
 * @package
 */
Blockly.WorkspaceSvg.prototype.clearGesture = function() {
  this.currentGesture_ = null;
};

/**
 * Cancel the current gesture, if one exists.
 * @package
 */
Blockly.WorkspaceSvg.prototype.cancelCurrentGesture = function() {
  if (this.currentGesture_) {
    this.currentGesture_.cancel();
  }
};

/**
 * Don't even think about using this function before talking to rachel-fenichel.
 *
 * Force a drag to start without clicking and dragging the block itself.  Used
 * to attach duplicated blocks to the mouse pointer.
 * @param {!Object} fakeEvent An object with the properties needed to start a
 *     drag, including clientX and clientY.
 * @param {!Blockly.BlockSvg} block The block to start dragging.
 * @package
 */
Blockly.WorkspaceSvg.prototype.startDragWithFakeEvent = function(fakeEvent,
    block) {
  Blockly.Touch.clearTouchIdentifier();
  Blockly.Touch.checkTouchIdentifier(fakeEvent);
  var gesture = block.workspace.getGesture(fakeEvent);
  gesture.forceStartBlockDrag(fakeEvent, block);
};

/**
 * Don't even think about using this function before talking to rachel-fenichel.
 *
 * Force a drag to start without clicking and dragging the frame itself.  Used
 * to attach duplicated frame to the mouse pointer.
 * @param {!Object} fakeEvent An object with the properties needed to start a
 *     drag, including clientX and clientY.
 * @param {!Blockly.Frame} frame The frame to start dragging.
 * @package
 */
Blockly.WorkspaceSvg.prototype.startDragFrameWithFakeEvent = function(fakeEvent,
    frame) {
  Blockly.Touch.clearTouchIdentifier();
  Blockly.Touch.checkTouchIdentifier(fakeEvent);
  var gesture = frame.workspace.getGesture(fakeEvent);
  gesture.forceStartFrameDrag(fakeEvent, frame);
};

/**
 * Get the audio manager for this workspace.
 * @return {Blockly.WorkspaceAudio} The audio manager for this workspace.
 */
Blockly.WorkspaceSvg.prototype.getAudioManager = function() {
  return this.audioManager_;
};

/**
 * Get the grid object for this workspace, or null if there is none.
 * @return {Blockly.Grid} The grid object for this workspace.
 * @package
 */
Blockly.WorkspaceSvg.prototype.getGrid = function() {
  return this.grid_;
};

// Export symbols that would otherwise be renamed by Closure compiler.
Blockly.WorkspaceSvg.prototype['setVisible'] =
    Blockly.WorkspaceSvg.prototype.setVisible;

/**
 * Render every block again, children before parents, without bumping.
 * For a change that alters every block's size, such as the font.
 * @package
 */
Blockly.WorkspaceSvg.prototype.rerenderAll = function() {
  var blocks = this.getAllBlocks(true);
  // A field only measures itself again once its width is forgotten; the font
  // or the grid may have moved under it.  Image fields keep theirs: they have
  // nothing to measure and would collapse to nothing.
  for (var b = 0; b < blocks.length; b++) {
    var inputs = blocks[b].inputList;
    for (var j = 0; j < inputs.length; j++) {
      var fields = inputs[j].fieldRow;
      for (var k = 0; k < fields.length; k++) {
        if (fields[k].textElement_ && fields[k].size_) {
          fields[k].size_.width = 0;
        }
      }
    }
  }
  for (var i = blocks.length - 1; i >= 0; i--) {
    if (blocks[i].rendered) {
      blocks[i].render(false);
    }
  }
  if (this.textLayer) {
    this.textLayer.invalidate();
    this.textLayer.scheduleDraw();
  }
};

/**
 * Take a new set of colours without being injected again.
 *
 * The colour table is global, so the override happens once for everyone; what
 * is per workspace is the blocks already drawn, which carry their category's
 * colours baked into their SVG.  Those are walked and recoloured by category;
 * an extension's blocks, which own their colours, keep them -- but are put
 * through the block palette again when it has changed (Block#repaint).  The
 * grid and the painted labels are refreshed too.
 * @param {!Object} colours Colour overrides, as the inject option takes them.
 * @param {string=} opt_gridColour A new grid colour.
 * @param {boolean=} opt_rerender Also re-render every block (the font moved).
 */
/**
 * 这块积木上有没有下拉字段。
 *
 * 用来认出「菜单影子」—— 换色时它要跟着父积木走，而数字 / 文本那种白色影子不能。
 * @param {!Blockly.BlockSvg} block 积木。
 * @return {boolean} 有没有。
 * @private
 */
Blockly.WorkspaceSvg.hasDropdownField_ = function(block) {
  for (var i = 0, input; input = block.inputList[i]; i++) {
    for (var j = 0, field; field = input.fieldRow[j]; j++) {
      if (field instanceof Blockly.FieldDropdown) {
        return true;
      }
    }
  }
  return false;
};

Blockly.WorkspaceSvg.prototype.recolour = function(colours, opt_gridColour, opt_rerender) {
  Blockly.Colours.overrideColours(colours);
  var blocks = this.getAllBlocks(false);
  for (var i = 0, block; block = blocks[i]; i++) {
    if (block.isInsertionMarker()) {
      block.setColour(Blockly.Colours.insertionMarker);
      continue;
    }
    // 白色输入格跟着输入框底色走（积木配色可以把它换成深色）；描边仍是父积木给的。
    if (block.fieldColoured_) {
      var field = Blockly.Colours.textField;
      if (block.getColour().toUpperCase() !== String(field).toUpperCase()) {
        block.setColour(field, field, block.getColourTertiary());
      } else if (block.rendered && block.inputList.some(function(input) {
        return input.fieldRow.some(function(f) {
          return f instanceof Blockly.FieldTextDropdown && f.dropdownFirst_;
        });
      })) {
        // 底色没变、只换了输入框字色时，可输入下拉也要跟着换。
        block.updateColour();
      }
      continue;
    }
    var key = Blockly.Colours.categoryKey(block.getCategory());
    var set = key && Blockly.Colours[key];
    if (set && set.primary) {
      block.setColour(set.primary, set.secondary, set.tertiary);
      /*
       * 渐变也要跟着换。
       *
       * setColour 只动三个颜色，不认识 colourGradient_ —— 不在这儿重设的话，换完主题
       * 这块积木会用「新主色 → 旧渐变色」，或者明明新主题没声明渐变却还拖着旧的。
       * 这一类没声明渐变就清成 null，回到纯色。
       *
       * 扩展自己在 blockInfo 里给的那种不走这条路：它们的类别不在 Blockly.Colours 里，
       * 上面那个 if 就进不来，每次建积木时从 JSON 重新读。
       */
      if (block.setColourGradient) {
        block.setColourGradient(set.gradient || null);
      }
      continue;
    }
    /*
     * 菜单影子跟着父积木那一类走。
     *
     * 「将造型切换为 (造型1 ▾)」里那块下拉是一个影子积木（looks_costume 这类），
     * 它**自己没有类别**：定义里直接写死了 `Colours.looks.secondary`，那是造它的
     * 那一刻的值。于是换了类别色之后这一趟整个跳过它，父积木变了色、里面那块菜单
     * 还是旧的 —— 积木栏里下一次重建能盖掉，工作区里已经摆好的那些永远好不了。
     *
     * 只认「带下拉的影子」：数字和文本那种白色影子也没有类别，它们本来就该是白的，
     * 不能跟着父积木染色。自制积木的下拉参数也在这里被染一道，但它有自己的
     * refreshStackColour_，下面那一趟会把它盖回去。
     */
    if (block.isShadow() && Blockly.WorkspaceSvg.hasDropdownField_(block)) {
      var owner = block.getParent();
      var ownerKey = owner && Blockly.Colours.categoryKey(owner.getCategory());
      var ownerSet = ownerKey && Blockly.Colours[ownerKey];
      if (ownerSet && ownerSet.secondary) {
        block.setColour(
            ownerSet.secondary, ownerSet.secondary, ownerSet.tertiary);
        continue;
      }
    }
    // 扩展积木（和别的自带颜色的积木）：颜色不在类别表里，按原色重走一遍积木配色。
    // 配色没换过就什么都不做。
    block.repaint();
  }
  // 自制积木自己配的颜色不归类别色管：按类别刷完之后让它们把自己的颜色穿回去
  //（定义帽子、原型块、调用块各自记着颜色；定义里的参数积木从根上取）。
  for (var i = 0, block; block = blocks[i]; i++) {
    if (block.refreshStackColour_ && !block.isInsertionMarker()) {
      block.refreshStackColour_();
    }
  }
  // 创建于非白色输入框主题下的扩展菜单，以及其他浅色可输入下拉，也要跟随新的文字配色。
  for (var t = 0; t < blocks.length; t++) {
    var dropdownBlock = blocks[t];
    if (!dropdownBlock.rendered || dropdownBlock.fieldColoured_ ||
        dropdownBlock.isInsertionMarker()) {
      continue;
    }
    var hasTextDropdown = dropdownBlock.inputList.some(function(input) {
      return input.fieldRow.some(function(f) {
        return f instanceof Blockly.FieldTextDropdown && f.dropdownFirst_;
      });
    });
    if (hasTextDropdown) {
      dropdownBlock.updateColour();
    }
  }

  if (opt_gridColour && this.grid_) {
    this.grid_.setColour(opt_gridColour);
  }
  if (opt_rerender) {
    this.rerenderAll();
  } else if (this.textLayer) {
    this.textLayer.invalidate();
    this.textLayer.scheduleDraw();
  }
  var flyout = this.getFlyout && this.getFlyout();
  if (flyout && flyout.workspace_ && flyout.workspace_ !== this) {
    flyout.workspace_.recolour(colours, undefined, opt_rerender);
  }
};
Blockly.WorkspaceSvg.prototype['recolour'] = Blockly.WorkspaceSvg.prototype.recolour;
Blockly.WorkspaceSvg.prototype['rerenderAll'] = Blockly.WorkspaceSvg.prototype.rerenderAll;
