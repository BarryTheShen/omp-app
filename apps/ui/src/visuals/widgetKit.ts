/**
 * The kit every ` ```widget ` gets as the global `omp` (WIDGETS-PLAN.md, modules 2 and 4): the app's colours, a canvas
 * that stays sharp and fits the column, dragging that works for mouse, pen and finger alike, and a slider whose changing
 * value cannot move it (mxi0s7rpwfm1g5: a value label beside a slider grew, the slider shrank under the pointer and its
 * thumb jumped). Plain script text, put into the frame before the widget's own document.
 */
export const WIDGET_KIT = `<script>(function(){
var kit = {};
// The app's colours now (they follow the app's theme: listen for "omp-theme" to redraw).
kit.theme = function () {
  var s = getComputedStyle(document.documentElement);
  function v(n) { return s.getPropertyValue(n).trim(); }
  return { fg: v("--omp-fg"), muted: v("--omp-muted"), accent: v("--omp-accent"), border: v("--omp-border"),
    raised: v("--omp-raised"), bg: v("--omp-bg"), dark: s.colorScheme.indexOf("dark") !== -1 };
};
// A canvas as wide as its parent, sharp on any screen; draw(ctx, width, height, theme) runs now, on resize and on a
// theme change. height: a number of CSS pixels, or a function of the width. Returns { canvas, redraw }.
kit.canvas = function (parent, draw, height) {
  var canvas = parent instanceof HTMLCanvasElement ? parent : parent.appendChild(document.createElement("canvas"));
  var box = canvas.parentElement;
  canvas.style.display = "block";
  canvas.style.width = "100%";
  canvas.style.touchAction = "none";
  function redraw() {
    var w = Math.max(1, box.clientWidth);
    var h = typeof height === "function" ? height(w) : height || Math.round(w * 0.62);
    var r = window.devicePixelRatio || 1;
    canvas.style.height = h + "px";
    if (canvas.width !== Math.round(w * r) || canvas.height !== Math.round(h * r)) {
      canvas.width = Math.round(w * r);
      canvas.height = Math.round(h * r);
    }
    var ctx = canvas.getContext("2d");
    ctx.setTransform(r, 0, 0, r, 0, 0);
    ctx.clearRect(0, 0, w, h);
    draw(ctx, w, h, kit.theme());
  }
  var last = -1;
  new ResizeObserver(function () { if (box.clientWidth !== last) { last = box.clientWidth; redraw(); } }).observe(box);
  addEventListener("omp-theme", redraw);
  redraw();
  return { canvas: canvas, redraw: redraw };
};
// Dragging on an element: start/move/end get { x, y } in the element's CSS pixels (move also dx, dy since the last
// call). The pointer is captured, so a drag that leaves the element keeps going; touch does not scroll the page.
kit.drag = function (el, on) {
  var last = null;
  el.style.touchAction = "none";
  function at(e) { var b = el.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; }
  el.addEventListener("pointerdown", function (e) {
    el.setPointerCapture(e.pointerId);
    last = at(e);
    if (on.start) on.start(last, e);
  });
  el.addEventListener("pointermove", function (e) {
    if (!last) return;
    var p = at(e);
    p.dx = p.x - last.x;
    p.dy = p.y - last.y;
    last = p;
    if (on.move) on.move(p, e);
  });
  function stop(e) { if (!last) return; last = null; if (on.end) on.end(at(e), e); }
  el.addEventListener("pointerup", stop);
  el.addEventListener("pointercancel", stop);
};
// A slider with its label and value on a line above it, so a changing value never moves it. o: { label, min, max,
// step, value, format(value) -> text, onInput(value) }; parent defaults to the body. Returns the <input>.
kit.slider = function (o, parent) {
  var wrap = document.createElement("label");
  wrap.className = "omp-slider";
  var head = document.createElement("span");
  head.className = "omp-slider-head";
  var name = document.createElement("span");
  name.textContent = o.label || "";
  var out = document.createElement("output");
  var input = document.createElement("input");
  input.type = "range";
  input.min = o.min == null ? 0 : o.min;
  input.max = o.max == null ? 1 : o.max;
  input.step = o.step == null ? "any" : o.step;
  input.value = o.value == null ? input.min : o.value;
  function show() { var v = Number(input.value); out.textContent = o.format ? o.format(v) : String(v); return v; }
  input.addEventListener("input", function () { var v = show(); if (o.onInput) o.onInput(v); });
  show();
  head.appendChild(name);
  head.appendChild(out);
  wrap.appendChild(head);
  wrap.appendChild(input);
  (parent || document.body).appendChild(wrap);
  return input;
};
window.omp = kit;
})()</script>`;

/** The kit's own look: the slider's head line over a slider as wide as the column. */
export const WIDGET_KIT_STYLE = `:where(.omp-slider){display:flex;flex-direction:column;gap:2px;margin:6px 0}
:where(.omp-slider-head){display:flex;justify-content:space-between;gap:8px}
:where(.omp-slider input[type=range]){width:100%;margin:0}`;
