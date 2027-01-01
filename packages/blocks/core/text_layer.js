/**
 * @license
 * Visual Blocks Editor
 *
 * Copyright 2024 Google Inc.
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
 * @fileoverview Paints block labels into a canvas instead of leaving them as
 * SVG text.
 * @author perf
 */
'use strict';

goog.provide('Blockly.TextLayer');


/**
 * Draws the static labels of a workspace's blocks into a single 2D canvas.
 *
 * Panning a dense workspace is not limited by rasterisation.  A trace of a
 * 90-frame pan over 8000 blocks, 6304 nodes on screen, put 14.8ms a frame in
 * LocalFrameView::RunPaintLifecyclePhase and 10.6ms in
 * PaintArtifactCompositor::Update, with style and layout at zero.  That is
 * Blink re-recording the display list and rebuilding the compositor's
 * property trees every frame, and it scales with the number of display items
 * on screen rather than with how far the pan travels.
 *
 * 1904 of those 6304 nodes are <text>, and they account for about half the
 * cost: hiding them alone took the same pan from 26.7ms a frame to 18.3ms.
 * Nothing cheaper moves the number.  Measured and rejected: shape-rendering
 * and text-rendering hints, a different font family, dropping the synthesised
 * 500 weight, quantising the pan to whole device pixels, will-change,
 * contain:paint, forcing a compositor layer, and freezing the culling that
 * mutates the DOM mid-pan -- with zero DOM writes the paint phase still ran
 * 13.3ms a frame.  Fewer display items is the only lever.
 *
 * So the labels move here, where all of them together are one display item.
 * Drawing 1904 of them into a 4207x2300 canvas measured 1.9ms a frame,
 * against roughly 8ms of paint for the same text as SVG.
 *
 * The <text> elements stay in the DOM, hidden with an inline display:none.
 * They remain the authority for geometry, hit testing, editing and
 * accessibility; this class only takes over painting them.
 *
 * @param {!Blockly.WorkspaceSvg} workspace The workspace to draw labels for.
 * @constructor
 */
Blockly.TextLayer = function(workspace) {
  /** @type {!Blockly.WorkspaceSvg} @private */
  this.workspace_ = workspace;

  /**
   * Scratch space for draw, reused so a pan allocates nothing.  Holds block,
   * bounds and dragged-flag triples.  Per layer, not per prototype: an editor
   * can have several workspaces open at once, and they would otherwise share
   * one array and overwrite each other's frame.
   * @type {!Array}
   * @private
   */
  this.live_ = [];

  /** @type {!Array.<boolean>} @private */
  this.occluded_ = [];

  /**
   * Comment rectangles on this frame, flat as x, y, width, height.  Reused
   * between frames so reading them allocates nothing.
   * @type {!Array.<number>}
   * @private
   */
  this.boxes_ = [];

  /**
   * The same, as of the last real repaint, so a comment that has moved can be
   * spotted.  See collectComments_ for why the geometry generation cannot
   * answer this.
   * @type {!Array.<number>}
   * @private
   */
  this.drawnBoxes_ = [];
  /** @type {HTMLCanvasElement} @private */
  this.canvas_ = null;
  /** @type {CanvasRenderingContext2D} @private */
  this.ctx_ = null;
  /** @private */
  this.ratio_ = 1;
  /**
   * 这一层现在是否接管标签：null 是还没判断过，见 DENSE_AT。
   * @type {?boolean}
   * @private
   */
  this.dense_ = null;
  /** canvas 上现在什么都没画。 @private */
  this.blank_ = false;
  /** @private */
  this.cssWidth_ = 0;
  /** @private */
  this.cssHeight_ = 0;
  /** @private */
  this.left_ = 0;
  /** @private */
  this.top_ = 0;
};

/**
 * Whether labels are painted here rather than as SVG text.  Off restores the
 * previous behaviour, which is what the A/B comparison measures against.
 * @type {boolean}
 */
Blockly.TextLayer.ENABLED = true;

/**
 * 画进 canvas 的门槛：绘制区里的标签数。
 *
 * canvas 上的字和 SVG 字不是同一条路径画出来的。macOS 上的 Chrome 给页面文字做字体
 * 平滑（笔画略加粗），透明 canvas 上的字不做，于是积木从积木栏拖进工作区，字就变细了。
 * 这一层换来的是几千个标签同屏时的平移帧时间，标签少的时候 SVG 文字的绘制本来就不贵，
 * 所以少的时候让积木自己画字，只有密到这个数才接管。
 *
 * 进出用两个数，中间留一段：平移时标签数在一个门槛上下晃，不该每帧换一次画法。
 * @type {number}
 */
Blockly.TextLayer.DENSE_AT = 600;

/**
 * 已经接管时，标签数少于这个才交还。见 DENSE_AT。
 * @type {number}
 */
Blockly.TextLayer.SPARSE_BELOW = 400;

/**
 * The looks block text can have, matching css.js.  12pt is 16px and 11pt is
 * 14.67px; the canvas context is scaled by the workspace scale, so these are
 * stated in workspace units.  The dark fill is filled in at draw time from
 * the theme, which substitutes it into the stylesheet at injection.
 * @const
 */
Blockly.TextLayer.STYLES = {
  'light': {fill: '#fff', font: '500 16px "Helvetica Neue", Helvetica, sans-serif'},
  'light-small': {fill: '#fff', font: '500 14.67px "Helvetica Neue", Helvetica, sans-serif'},
  'dark': {fill: null, font: '500 16px "Helvetica Neue", Helvetica, sans-serif'},
  'dark-small': {fill: null, font: '500 14.67px "Helvetica Neue", Helvetica, sans-serif'}
};

/**
 * Workspace units of slack around the viewport, so a label whose anchor has
 * just left the visible area is still drawn while part of it shows.
 * @const
 */
Blockly.TextLayer.PAD = 120;

/**
 * Screen pixels drawn beyond each edge of the workspace.
 *
 * Panning does not change the labels, only where they belong, so most frames
 * can move the canvas with a transform the compositor applies instead of
 * repainting it.  This is how far it can move before the strip coming into
 * view runs off what was painted and a real repaint is needed: at 40px a
 * frame, one repaint every eight frames instead of one every frame.
 *
 * The cost is area.  A wider margin means a bigger bitmap to clear and hand
 * to the GPU each time a repaint does happen, so this trades one against the
 * other rather than being free.
 * @const
 */
Blockly.TextLayer.MARGIN = 320;

/**
 * Build the canvas and put it over the workspace.
 *
 * The canvas is bigger than the workspace and sits inside a clip, so it can
 * be shifted without exposing an unpainted edge and without ever painting
 * over the flyout or the toolbox.
 * @param {!Element} container The injection div.
 */
Blockly.TextLayer.prototype.createDom = function(container) {
  this.clip_ = document.createElement('div');
  this.clip_.className = 'blocklyTextLayerClip';
  this.canvas_ = document.createElement('canvas');
  this.canvas_.className = 'blocklyTextLayer';
  this.clip_.appendChild(this.canvas_);
  container.appendChild(this.clip_);
  this.ctx_ = this.canvas_.getContext('2d');
  return this.canvas_;
};

/**
 * Build the canvas on first use.
 *
 * The workspace's DOM is created before it is injected into a page, so there
 * is nothing to attach to at construction time.
 * @return {boolean} True if there is a canvas to draw on.
 * @private
 */
Blockly.TextLayer.prototype.ensureDom_ = function() {
  if (this.ctx_) {
    return true;
  }
  var svg = this.workspace_.getParentSvg();
  if (!svg || !svg.parentNode) {
    return false;
  }
  this.createDom(svg.parentNode);
  this.resize();
  return true;
};

/**
 * Force the next draw to repaint rather than shift what is already painted.
 *
 * draw() skips the work when nothing it watches has moved, so anything that
 * changes what should be painted without moving anything -- an editor opening
 * over a field, the layer being switched on -- has to say so.
 * @package
 */
Blockly.TextLayer.prototype.invalidate = function() {
  this.drawn_ = false;
};

/**
 * Repaint on the next frame.  Rendering a block moves labels, but a render
 * pass touches many blocks and each one must not trigger its own repaint.
 * @package
 */
Blockly.TextLayer.prototype.scheduleDraw = function() {
  if (this.drawQueued_ || this.dead_ || !Blockly.TextLayer.ENABLED) {
    return;
  }
  this.drawQueued_ = true;
  var self = this;
  requestAnimationFrame(function() {
    self.drawQueued_ = false;
    if (!self.dead_) {
      self.draw();
    }
  });
};

/**
 * 这一层不要了。
 *
 * 光把工作区对它的引用置空是不够的：排在下一帧的那次重画攥着的是**这个对象**，
 * 到点照样跑、照样把 `<text>` 收进 canvas 并设成 display:none。缩略图正是这么掉
 * 字的 —— 摘层和画头一块积木在同一次同步调用里，那一帧一到，刚画好的字就没了。
 *
 * 所以要留个话给它：已经排队的那一次醒过来先看一眼自己还算不算数。顺带把已经
 * 收走的字还回去，不然这一层负责的那些标签就永远空着了。
 * @package
 */
Blockly.TextLayer.prototype.dispose = function() {
  this.dead_ = true;
  if (this.chromeTimer_) {
    clearTimeout(this.chromeTimer_);
    this.chromeTimer_ = 0;
  }
  var all = this.workspace_ ? this.workspace_.getAllBlocks() : [];
  for (var i = 0, block; block = all[i]; i++) {
    for (var j = 0, input; input = block.inputList[j]; j++) {
      for (var k = 0, field; field = input.fieldRow[k]; k++) {
        var text = field.textElement_;
        if (text && text.blocklyOnTextLayer_) {
          text.style.display = '';
          text.blocklyOnTextLayer_ = false;
        }
      }
    }
  }
};

/**
 * 把画布的像素还掉：宽高设成 0，再忘掉量过的尺寸，下次 resize 照新的量重建。
 *
 * 画布按工作区大小再加两边 MARGIN 开，一个铺满的工作区一千多乘一千多，一张就是
 * 十来 MB 的位图（还要在 GPU 进程里再占一份）。停放的工作区不在文档里、不会画，
 * 却一直攥着这张图；编辑器最多停放八个。所以停放时还掉，取回时 svgResize 走到
 * resize 会照当时的尺寸重开一张，draw 再从头画。
 *
 * 字已经交给画布的那些 <text> 还是 display:none，但它们和画布一起不在文档里，
 * 回来第一帧 draw 就重新认领或者交还，看不到空档。
 * @package
 */
Blockly.TextLayer.prototype.releaseCanvas = function() {
  if (!this.canvas_) {
    return;
  }
  this.canvas_.width = 0;
  this.canvas_.height = 0;
  this.cssWidth_ = 0;
  this.cssHeight_ = 0;
  this.drawn_ = false;
  this.blank_ = true;
};

/** @type {boolean} @private */
Blockly.TextLayer.prototype.dead_ = false;

/**
 * The clip-path the floating controls were last cut out with; see
 * updateChromeClip_.
 * @type {string}
 * @private
 */
Blockly.TextLayer.prototype.chromeHoles_ = '';

/** @type {number} @private */
Blockly.TextLayer.prototype.chromeTimer_ = 0;

/** @type {boolean} @private */
Blockly.TextLayer.prototype.drawQueued_ = false;

/**
 * Match the canvas to the workspace's visible area.
 *
 * The canvas starts at the workspace origin rather than at the top left of
 * the injection div, so it does not cover the flyout or the toolbox.
 * @package
 */
Blockly.TextLayer.prototype.resize = function() {
  if (!this.canvas_) {
    return;
  }
  var svg = this.workspace_.getParentSvg();
  if (!svg || !svg.width || !svg.width.baseVal) {
    return;
  }
  var metrics = this.workspace_.getMetrics();
  var left = metrics ? metrics.absoluteLeft : 0;
  var top = metrics ? metrics.absoluteTop : 0;
  var width = Math.max(0, svg.width.baseVal.value - left);
  var height = Math.max(0, svg.height.baseVal.value - top);
  var ratio = window.devicePixelRatio || 1;
  if (width === this.cssWidth_ && height === this.cssHeight_ &&
      ratio === this.ratio_ && left === this.left_ && top === this.top_) {
    // 尺寸一点没变，控件也可能被挪了：积木栏靠右折叠时缩放按钮往左让开是一条纯
    // CSS 位移，工作区大小一动不动。洞还是得重新量。
    this.scheduleChromeClip_();
    return;
  }
  this.cssWidth_ = width;
  this.cssHeight_ = height;
  this.ratio_ = ratio;
  this.left_ = left;
  this.top_ = top;
  var margin = Blockly.TextLayer.MARGIN;
  this.clip_.style.left = left + 'px';
  this.clip_.style.top = top + 'px';
  this.clip_.style.width = width + 'px';
  this.clip_.style.height = height + 'px';
  this.canvas_.style.left = -margin + 'px';
  this.canvas_.style.top = -margin + 'px';
  this.canvas_.style.width = (width + 2 * margin) + 'px';
  this.canvas_.style.height = (height + 2 * margin) + 'px';
  // Setting width/height also clears the canvas, so only do it on a change.
  this.canvas_.width = Math.round((width + 2 * margin) * ratio);
  this.canvas_.height = Math.round((height + 2 * margin) * ratio);
  this.scheduleChromeClip_();
  this.drawn_ = false;
};

/**
 * 把浮在工作区上的那几个控件从这一层里挖掉，过一会儿再挖一次。
 *
 * 挖在**外层那个 clip 上，不是画布上**。画布会被平移：平移时这一层不重画，只给
 * 画布加一个 translate3d 交给合成器 —— 画进画布里的洞会跟着一起滑走，于是一拖动
 * 工作区，字又盖回按钮上，另一头还多出一个空洞。clip 这个 div 是不动的，洞钉在
 * 屏幕上才对。
 * @private
 */
Blockly.TextLayer.prototype.scheduleChromeClip_ = function() {
  this.updateChromeClip_();
  /*
   * 再补一次晚的。
   *
   * 缩放按钮的让位是一条带过渡的 CSS 位移（gandi-gui 的 panels.css，240ms），
   * svgResize 在过渡**起步时**就叫到了这里，这一刻量到的还是旧位置；过渡结束时
   * 没有任何人再叫一次 resize，洞就会永远停在动画的起点。
   */
  if (this.chromeTimer_) {
    clearTimeout(this.chromeTimer_);
  }
  var self = this;
  this.chromeTimer_ = setTimeout(function() {
    self.chromeTimer_ = 0;
    if (!self.dead_) {
      self.updateChromeClip_();
    }
  }, 400);
};

/**
 * The workspace's floating controls, as holes in this layer.
 *
 * 积木上的字为了性能画在一张 canvas 上，那张 canvas 是工作区 SVG 外面的兄弟节点、
 * z-index:1，而缩放按钮、垃圾桶画在 SVG **里面** —— 同级比下来画布永远在上面，于是
 * 积木一滚到右下角，它的字就压在那三颗按钮上。滚动条同理（它们也是 SVG 的兄弟，但
 * 排在画布前面）。
 *
 * 挖洞而不是调 z-index：要让按钮盖过字，得把它们搬出工作区 SVG 另开一层，那会牵到
 * Blockly 自己算位置、算拖放热区的一整套。挖洞只动这一个文件，表现也正是想要的 ——
 * 字滚到按钮底下就被挡住。
 *
 * 位置用 getBoundingClientRect 量：缩放按钮那条让位是 CSS transform，控件自己的
 * left_ / top_ 里没有。量完存成一条 clip-path 放着，只在 resize 时重量 —— 这一层在
 * 拖动时每帧重画，每帧逼一次布局正是 PERFORMANCE.md 在治的那件事。
 * @private
 */
Blockly.TextLayer.prototype.updateChromeClip_ = function() {
  if (!this.clip_) {
    return;
  }
  var ws = this.workspace_;
  var parts = [];
  if (ws.zoomControls_) {
    parts.push(ws.zoomControls_.svgGroup_);
  }
  if (ws.trashcan) {
    parts.push(ws.trashcan.svgGroup_);
  }
  /*
   * 滚动条不挖。
   *
   * 只挖真的挡得住东西的控件。滚动条的轨道是 opacity: 0（css.js 里的
   * blocklyScrollbarBackground），滑块也只有 0.3 的不透明度 —— 它们本来就挡不住
   * 底下的字。而轨道沿着整条右边和整条下边，挖掉就是在两条边上各开一道 14px 的
   * 空白：一个看不见的东西，却让边上的积木成片地掉字。实测过，比原来的样子难看。
   */
  var w = this.cssWidth_;
  var h = this.cssHeight_;
  var holes = '';
  if (w > 0 && h > 0) {
    var base = this.clip_.getBoundingClientRect();
    /*
     * getBoundingClientRect 给的是屏幕上的像素，clip-path 要的是这个 div 自己的坐标。
     * 页面没缩放时两者一样；嵌在社区站里时宿主页面会把编辑器整个缩放（CSS zoom 或
     * transform: scale），量出来的差要按比例换回去，否则洞挖在按钮旁边，字照样盖在
     * 按钮上（反馈 #315）。
     */
    var sx = base.width ? w / base.width : 1;
    var sy = base.height ? h / base.height : 1;
    for (var i = 0; i < parts.length; i++) {
      var el = parts[i];
      // 积木栏那个工作区没有缩放按钮；藏起来的控件量出来是 0×0。
      if (!el || !el.parentNode || el.style.display === 'none') {
        continue;
      }
      var r = el.getBoundingClientRect();
      if (!r.width || !r.height) {
        continue;
      }
      var x = Math.max(0, (r.left - base.left) * sx);
      var y = Math.max(0, (r.top - base.top) * sy);
      var x2 = Math.min(w, (r.right - base.left) * sx);
      var y2 = Math.min(h, (r.bottom - base.top) * sy);
      if (x2 <= x || y2 <= y) {
        continue;
      }
      // 反着绕，于是默认的 nonzero 规则就把它当洞，不用写 fill-rule。
      holes += 'M' + x + ',' + y + 'V' + y2 + 'H' + x2 + 'V' + y + 'Z';
    }
  }
  if (holes === this.chromeHoles_) {
    return;
  }
  this.chromeHoles_ = holes;
  // 没有洞就别留着 clip-path：一个非矩形裁剪会让这一层多一个合成节点，而平移时
  // 这一层全靠合成器。
  this.clip_.style.clipPath = holes ?
      'path("M0,0H' + w + 'V' + h + 'H0Z' + holes + '")' : '';
};

/**
 * Stop painting labels here and give the SVG text back.
 * @param {boolean} enabled True to paint labels on the canvas.
 */
Blockly.TextLayer.prototype.setEnabled = function(enabled) {
  Blockly.TextLayer.ENABLED = enabled;
  if (!enabled) {
    // Every label, not just the ones on screen: a stack that scrolled away
    // while the layer had it still has its text hidden.
    var all = this.workspace_.getAllBlocks();
    for (var i = 0; i < all.length; i++) {
      var block = all[i];
      for (var j = 0, input; input = block.inputList[j]; j++) {
        for (var k = 0, field; field = input.fieldRow[k]; k++) {
          if (field.textElement_ && field.textElement_.blocklyOnTextLayer_) {
            field.textElement_.style.display = '';
            field.textElement_.blocklyOnTextLayer_ = false;
          }
        }
      }
    }
    if (this.ctx_) {
      this.drawn_ = false;
      Blockly.utils.setCssTransform(this.canvas_, '');
      this.ctx_.setTransform(1, 0, 0, 1, 0, 0);
      this.ctx_.clearRect(0, 0, this.canvas_.width, this.canvas_.height);
      this.blank_ = true;
    }
    this.dense_ = null;
  } else {
    this.drawn_ = false;
    this.draw();
  }
};

/**
 * Read where every visible comment is, into boxes_.
 *
 * Comments are collected separately from blocks because nothing else in this
 * file knows about them: dragging or resizing one touches no block, so
 * geometryGeneration_ does not move and the cheap shift path would keep a
 * stale frame on screen.  Comparing the rectangles is what notices instead,
 * which is why they are read every frame rather than only on a repaint.
 *
 * Only model fields and the bubble's own transform attribute are read, so this
 * costs no layout.  Comments are few; blocks are the ones there are thousands
 * of.
 * @param {!Blockly.WorkspaceSvg} ws The workspace.
 * @private
 */
Blockly.TextLayer.prototype.collectComments_ = function(ws) {
  var boxes = this.boxes_;
  boxes.length = 0;
  var comments = ws.topComments_;
  if (!comments) {
    return;
  }
  for (var i = 0; i < comments.length; i++) {
    var comment = comments[i];
    // A block comment that is not showing has no bubble and hides nothing.
    // Skipping it also keeps getXY out of its auto-positioning branch, which
    // would move the comment from inside a paint.
    if (!comment.getBoundingRectangle ||
        (comment.isVisible && !comment.isVisible())) {
      continue;
    }
    var box = comment.getBoundingRectangle();
    boxes.push(box.topLeft.x, box.topLeft.y,
        box.bottomRight.x - box.topLeft.x,
        box.bottomRight.y - box.topLeft.y);
  }
};

/**
 * Whether any comment has moved, resized, opened or closed since the last
 * repaint.
 * @return {boolean} True if the painted frame is out of date.
 * @private
 */
Blockly.TextLayer.prototype.commentsMoved_ = function() {
  var now = this.boxes_;
  var then = this.drawnBoxes_;
  if (now.length !== then.length) {
    return true;
  }
  for (var i = 0; i < now.length; i++) {
    if (now[i] !== then[i]) {
      return true;
    }
  }
  return false;
};

/**
 * Repaint every label that is currently on screen.
 *
 * Called once per frame while the workspace moves, so everything expensive --
 * walking stacks, reading transforms out of the DOM, measuring text -- happens
 * in getCachedLabelItems and is reused until the geometry changes.  All this
 * does is set one transform and run fillText.
 * @package
 */
Blockly.TextLayer.prototype.draw = function() {
  if (!Blockly.TextLayer.ENABLED || !this.ensureDom_()) {
    return;
  }
  var ws = this.workspace_;
  // RTL puts fields at negative offsets and mirrors the block path; the
  // arithmetic below assumes neither, so leave those workspaces as SVG text.
  if (ws.RTL || !ws.getCanvas()) {
    return;
  }
  var scale = ws.scale;
  // Where the block canvas currently sits, in the parent SVG's coordinates.
  // While a gesture is in flight the canvas is parked on the drag surface and
  // the translation lives on the surface's HTML wrapper instead.
  var origin = ws.isDragSurfaceActive_ ?
      ws.workspaceDragSurface_.getSurfaceTranslation() :
      Blockly.utils.getRelativeXY(ws.getCanvas());
  var generation = ws.geometryGeneration_;
  /*
   * 工作区里现在有几串。
   *
   * 这是「积木集合变没变」的兜底判据，代价是一次整数比较。generation 只由 render 和
   * translate 推动，都是「积木动了」；「积木没了」是另一回事，而画布会原样留着上一帧
   * ——那就是残影。dispose 现在自己会推 generation（见 BlockSvg.dispose），这里再拦
   * 一道：将来任何一条不走 dispose 就改动了积木集合的路径，也逃不掉重画。
   *
   * 用模型里的 topBlocks_ 而不是 intersectionObserver.observing：后者会随着视口裁剪
   * 增删，平移时每一帧都在变，拿它当判据等于把这条快速路径整个废掉。
   */
  var tops = ws.topBlocks_ ? ws.topBlocks_.length : -1;
  this.collectComments_(ws);

  // Panning does not change the labels, only where they belong.  If nothing
  // else has moved and the canvas was painted with enough margin to cover how
  // far it has come, shifting it is a compositor operation and the frame is
  // over: no clear, no fillText, no walking the workspace.
  if (this.drawn_ && this.drawnScale_ === scale &&
      this.drawnGeneration_ === generation && this.drawnTops_ === tops &&
      !this.commentsMoved_()) {
    var dx = origin.x - this.drawnOriginX_;
    var dy = origin.y - this.drawnOriginY_;
    var margin = Blockly.TextLayer.MARGIN;
    if (dx <= margin && dx >= -margin && dy <= margin && dy >= -margin) {
      Blockly.utils.setCssTransform(this.canvas_,
          'translate3d(' + dx + 'px,' + dy + 'px,0)');
      return;
    }
  }
  this.drawn_ = false;

  var ctx = this.ctx_;
  var ratio = this.ratio_;
  Blockly.utils.setCssTransform(this.canvas_, '');
  if (!this.blank_) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas_.width, this.canvas_.height);
    this.blank_ = true;
  }
  if (scale < Blockly.IntersectionObserver.TEXT_MIN_SCALE) {
    // Labels are dropped entirely at this zoom, so there is nothing to draw.
    return;
  }
  this.drawn_ = true;
  this.drawnScale_ = scale;
  this.drawnGeneration_ = generation;
  this.drawnTops_ = tops;
  this.drawnOriginX_ = origin.x;
  this.drawnOriginY_ = origin.y;
  this.drawnBoxes_.length = 0;
  for (var b = 0; b < this.boxes_.length; b++) {
    this.drawnBoxes_.push(this.boxes_[b]);
  }

  // The canvas hangs MARGIN outside the workspace on every side.
  var edge = Blockly.TextLayer.MARGIN;
  ctx.setTransform(scale * ratio, 0, 0, scale * ratio,
      (origin.x - this.left_ + edge) * ratio,
      (origin.y - this.top_ + edge) * ratio);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  var styles = Blockly.TextLayer.STYLES;
  var darkFill = Blockly.Colours.text || '#575E75';
  var style = '';
  var fill = '';

  // A field with its editor open is showing an HTML input over its own text.
  // Painting the label here would put it on top of what the user is typing,
  // so that one field goes back to being SVG until the editor closes.
  // Only the widget div matters: it puts an HTML input directly over the
  // field.  A dropdown menu opens beside its field and leaves the text alone.
  var editing = (Blockly.WidgetDiv && Blockly.WidgetDiv.owner_) || null;

  // The painted area, in workspace units: the workspace plus the margin the
  // canvas hangs outside it.  Everything in here is painted and claimed, so a
  // stack scrolling into view during a shift already has its label on the
  // canvas and its own text already hidden -- otherwise it would arrive
  // painted twice, once by each.
  var pad = Blockly.TextLayer.PAD + edge / scale;
  var minX = (this.left_ - origin.x) / scale - pad;
  var minY = (this.top_ - origin.y) / scale - pad;
  var maxX = minX + this.cssWidth_ / scale + 2 * pad;
  var maxY = minY + this.cssHeight_ / scale + 2 * pad;

  // Which stacks are on screen, and where.  Collected first because whether a
  // stack can be painted here depends on the others.
  var blocks = ws.intersectionObserver ?
      ws.intersectionObserver.observing : ws.getTopBlocks(false);
  var live = this.live_;
  live.length = 0;
  for (var i = 0; i < blocks.length; i++) {
    var block = blocks[i];
    if (!block.rendered) {
      continue;
    }
    // A stack whose own SVG is hidden should not have its labels painted
    // here either.  An editor that carries a stack into another window hides
    // the copy Blockly puts back before deleting it, and without this the
    // labels of that copy were still painted onto the canvas -- the block
    // itself invisible, its words flashing back at the place it left.
    //
    // Visibility as well as display: ending a drag puts a hidden block's
    // display back to 'block' (see BlockDragSurfaceSvg.clearAndHide), so
    // anything that wants a block to stay hidden across that has to say so
    // some other way.
    var root = block.getSvgRoot();
    if (root && (root.style.display === 'none' ||
        root.style.visibility === 'hidden')) {
      continue;
    }
    // A collapsed frame's blocks are not in the document at all.  This
    // canvas paints over everything, so without this their words would be
    // drawn across the collapsed bar -- the blocks gone, their labels there.
    if (block.frameHidden_) {
      continue;
    }
    // A frame mid-collapse fades its stacks out, and this canvas has no
    // opacity per stack: the blocks faded and their words did not.  Those
    // stacks paint their own text for the length of the animation, so hand
    // the labels back rather than merely skipping them -- skipping alone
    // would leave the SVG text hidden and the words gone entirely.
    if (block.frame_ && block.frame_.blocksOnOwnText_) {
      this.release_(block, block.getCachedLabelItems());
      continue;
    }
    var bounds;
    if (block.beingDragged_) {
      // A dragged stack rides a different surface, so its cached bounds --
      // taken where the drag began -- answer for somewhere it is not.
      var xy = block.getRelativeToSurfaceXY();
      var size = block.getHeightWidth();
      bounds = {x: xy.x, y: xy.y, width: size.width, height: size.height};
    } else {
      bounds = block.getCachedStackBounds();
    }
    if (bounds.x > maxX || bounds.x + bounds.width < minX ||
        bounds.y > maxY || bounds.y + bounds.height < minY) {
      continue;
    }
    live.push(block, bounds, block.beingDragged_ ? 1 : 0);
  }

  // 标签不多：交还给积木自己的 SVG 文字，见 DENSE_AT。
  var labels = 0;
  for (var i = 0; i < live.length; i += 3) {
    labels += live[i].getCachedLabelItems().length;
  }
  var dense = this.dense_ ? labels >= Blockly.TextLayer.SPARSE_BELOW :
      labels >= Blockly.TextLayer.DENSE_AT;
  if (!dense) {
    // 刚从接管状态退下来时，绘制区外面还有被藏了字的积木，一起还回去。
    var handBack = this.dense_ === false ? [] : ws.getTopBlocks(false);
    for (var i = 0; i < handBack.length; i++) {
      if (handBack[i].rendered) {
        this.release_(handBack[i], handBack[i].getCachedLabelItems());
      }
    }
    for (var i = 0; i < live.length; i += 3) {
      this.release_(live[i], live[i].getCachedLabelItems());
    }
    this.dense_ = false;
    this.drawn_ = false;
    return;
  }
  this.dense_ = true;
  this.blank_ = false;

  // The canvas has no z-order with the blocks: it paints over all of them.
  // Where two stacks overlap, the one underneath would show its labels
  // through the one on top -- which is exactly what happens when a block is
  // dragged across a script.  Those stacks keep their own SVG text, which is
  // ordered correctly by the document.  Overlap is uncommon, so this costs
  // little; a stack being dragged always counts as overlapping so that the
  // scripts it passes over are handed back before it reaches them.
  var occluded = this.occluded_;
  occluded.length = 0;
  var count = live.length / 3;
  for (var i = 0; i < count; i++) {
    occluded[i] = live[i * 3 + 2] === 1;
  }
  // Comments are the same problem with something that is not a stack.  They
  // are opaque and they paint above the blocks, because the bubble canvas is a
  // later sibling of the block canvas -- but the label canvas is above both,
  // so a script lying under a comment showed its words through it.  Anything a
  // comment covers goes back to its own SVG text, which the document orders
  // correctly against the bubble.
  var boxes = this.boxes_;
  for (var i = 0; i < boxes.length; i += 4) {
    var bx = boxes[i];
    var by = boxes[i + 1];
    var bw = boxes[i + 2];
    var bh = boxes[i + 3];
    for (var j = 0; j < count; j++) {
      if (occluded[j]) {
        continue;
      }
      var s = live[j * 3 + 1];
      if (s.x < bx + bw && bx < s.x + s.width &&
          s.y < by + bh && by < s.y + s.height) {
        occluded[j] = true;
      }
    }
  }

  for (var i = 0; i < count; i++) {
    var a = live[i * 3 + 1];
    for (var j = i + 1; j < count; j++) {
      if (occluded[i] && occluded[j]) {
        continue;
      }
      var c = live[j * 3 + 1];
      if (a.x < c.x + c.width && c.x < a.x + a.width &&
          a.y < c.y + c.height && c.y < a.y + a.height) {
        occluded[i] = true;
        occluded[j] = true;
      }
    }
  }

  for (var i = 0; i < count; i++) {
    var block = live[i * 3];
    var bounds = live[i * 3 + 1];
    var items = block.getCachedLabelItems();
    if (occluded[i]) {
      this.release_(block, items);
      continue;
    }
    this.claim_(block, items, editing);
    for (var j = 0; j < items.length; j++) {
      var item = items[j];
      if (item.field === editing || item.raised) {
        continue;
      }
      var y = bounds.y + item.y;
      if (y < minY || y > maxY) {
        continue;
      }
      var x = bounds.x + item.x;
      if (x < minX || x > maxX) {
        continue;
      }
      if (item.style !== style) {
        style = item.style;
        var spec = styles[style] || styles['light'];
        ctx.font = spec.font;
      }
      // 白字那一类跟着积木配色走（BlockSvg.updateLabelColour_），每块积木可以不一样
      var want = spec.fill ?
          (item.field.textDropdownColour_ ||
          (item.field.sourceBlock_ && item.field.sourceBlock_.labelFill_) || spec.fill) :
          darkFill;
      if (want !== fill) {
        fill = want;
        ctx.fillStyle = want;
      }
      ctx.fillText(item.text, x, y);
    }
  }
};

/**
 * Take over painting a stack's labels, hiding the SVG text that drew them.
 * @param {!Blockly.BlockSvg} block Top block of the stack.
 * @param {!Array} items The stack's labels.
 * @private
 */
Blockly.TextLayer.prototype.claim_ = function(block, items, opt_editing) {
  for (var i = 0; i < items.length; i++) {
    if (items[i].raised || (opt_editing && items[i].field === opt_editing)) {
      // Left to its own SVG text: an open editor needs it, and a block wearing
      // a cat needs its label under the cat's SVG rather than over it.
      var open = items[i].el;
      if (open.blocklyOnTextLayer_ !== false) {
        open.style.display = '';
        open.blocklyOnTextLayer_ = false;
      }
      continue;
    }
    var el = items[i].el;
    // Tracked on the element rather than on the stack, because a block can
    // leave one stack for another mid-drag.  Its label would then be hidden
    // by the stack it left and drawn by neither, which is how 26 labels went
    // invisible after a drag.  The element carries its own state, so whichever
    // stack owns it next hands it back or paints it.
    if (el.blocklyOnTextLayer_ !== true) {
      el.style.display = 'none';
      el.blocklyOnTextLayer_ = true;
    }
  }
};

/**
 * Hand a stack's labels back to its own SVG text.
 * @param {!Blockly.BlockSvg} block Top block of the stack.
 * @param {!Array} items The stack's labels.
 * @private
 */
Blockly.TextLayer.prototype.release_ = function(block, items) {
  for (var i = 0; i < items.length; i++) {
    var el = items[i].el;
    if (el.blocklyOnTextLayer_ !== false) {
      el.style.display = '';
      el.blocklyOnTextLayer_ = false;
    }
  }
};

/**
 * The font family labels are painted in, matching the stylesheet.
 * @type {string}
 */
Blockly.TextLayer.fontFamily_ = '"Helvetica Neue", Helvetica, sans-serif';

/**
 * Change the font family the labels are painted in.  The stylesheet's font is
 * a CSS variable the host sets; this keeps the canvas layer in step with it.
 * The caller clears Blockly.Field's width cache and re-renders.
 * @param {string} family A CSS font-family list.
 */
Blockly.TextLayer.setFontFamily = function(family) {
  var clean = (family || '').trim() || '"Helvetica Neue", Helvetica, sans-serif';
  if (clean == Blockly.TextLayer.fontFamily_) {
    return;
  }
  Blockly.TextLayer.fontFamily_ = clean;
  Blockly.TextLayer.rebuildStyles_();
};

/**
 * The label size in px; 16px is the stylesheet's 12pt.
 * @type {number}
 */
Blockly.TextLayer.fontSize_ = 16;

/**
 * Change the size labels are painted at, in px, matching --blockly-font-size
 * in the stylesheet.  The caller clears Blockly.Field's width cache and
 * re-renders.
 * @param {number} px The size.
 */
Blockly.TextLayer.setFontSize = function(px) {
  var size = Number(px);
  if (!isFinite(size) || size <= 0 || size == Blockly.TextLayer.fontSize_) {
    return;
  }
  Blockly.TextLayer.fontSize_ = size;
  Blockly.TextLayer.rebuildStyles_();
};

/**
 * Write the family and size into the four styles.
 * @private
 */
Blockly.TextLayer.rebuildStyles_ = function() {
  var family = Blockly.TextLayer.fontFamily_;
  var size = Blockly.TextLayer.fontSize_;
  var small = Math.round(size * 0.9167 * 100) / 100;
  var styles = Blockly.TextLayer.STYLES;
  styles['light'].font = '500 ' + size + 'px ' + family;
  styles['light-small'].font = '500 ' + small + 'px ' + family;
  styles['dark'].font = '500 ' + size + 'px ' + family;
  styles['dark-small'].font = '500 ' + small + 'px ' + family;
};
