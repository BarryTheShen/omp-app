// Made by tools/visuals-qt.ts from packages/visuals: do not edit.
// Qt's JavaScript lacks these later built-ins, which the sources call.
const define = (proto, name, value) => { if (!proto[name]) Object.defineProperty(proto, name, { value, writable: true, configurable: true }); };
define(String.prototype, "replaceAll", function (a, b) { return typeof a === "string" ? this.split(a).join(b) : this.replace(a, b); });
define(String.prototype, "trimStart", function () { return this.replace(/^\s+/, ""); });
define(String.prototype, "trimEnd", function () { return this.replace(/\s+$/, ""); });
define(Array.prototype, "flatMap", function (f) { const out = []; for (let i = 0; i < this.length; i++) { const v = f(this[i], i, this); if (Array.isArray(v)) out.push(...v); else out.push(v); } return out; });
define(Array.prototype, "at", function (i) { i = Math.trunc(i) || 0; if (i < 0) i += this.length; return this[i]; });
if (!Object.hasOwn) Object.hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
var UI_COMPONENTS = {
  Card: ["title", "subtitle"],
  Grid: ["columns"],
  Row: ["gap", "align"],
  Box: ["gap"],
  Title: [],
  Text: ["muted", "size", "weight"],
  Badge: ["tone"],
  Stat: ["label", "value", "delta", "unit"],
  Progress: ["value", "max", "label"],
  Table: ["columns", "rows"],
  List: ["items", "ordered"],
  KeyValue: ["items"],
  Steps: ["items", "current"],
  Flow: ["items"],
  Callout: ["tone", "title"],
  Chart: ["kind", "labels", "series", "unit"],
  Sparkline: ["values"],
  Slider: ["label", "value", "min", "max", "step", "onChange", "unit"],
  Toggle: ["label", "value", "onChange"],
  Select: ["label", "value", "options", "onChange"],
  Segmented: ["value", "options", "onChange"],
  Input: ["label", "value", "placeholder", "onChange"],
  Button: ["label", "onPress", "tone"],
  Equation: ["tex", "display"],
  Code: ["text", "language"],
  Icon: ["name"]
};
function isUiComponent(name) {
  return Object.hasOwn(UI_COMPONENTS, name);
}
function splitUi(source) {
  let at = 0;
  while (at < source.length) {
    if (source[at] === "<")
      return { statements: source.slice(0, at), markup: source.slice(at) };
    const next = source.indexOf(`
`, at);
    if (next === -1)
      break;
    at = next + 1;
  }
  return { statements: source, markup: "" };
}
function uiComponentsNamed(source) {
  var _a;
  const names = [];
  let at = source.indexOf("<");
  while (at !== -1 && names.length < 64) {
    let end = at + 1;
    while (end < source.length && /[A-Za-z0-9]/.test((_a = source[end]) !== null && _a !== undefined ? _a : ""))
      end++;
    const name = source.slice(at + 1, end);
    if (name && /^[A-Z]/.test(name) && !names.includes(name))
      names.push(name);
    at = source.indexOf("<", end);
  }
  return names;
}
function isUiHandle(value) {
  return typeof value === "object" && value !== null && typeof value.$handle === "number";
}
var TREE_ELEMENTS_MAX = 5000;
var TREE_LEVELS_MAX = 64;
function isUiTree(value) {
  let left = TREE_ELEMENTS_MAX;
  const isTree = (part, level) => {
    if (typeof part === "string")
      return true;
    if (typeof part !== "object" || part === null || level > TREE_LEVELS_MAX)
      return false;
    left -= 1;
    const { type, props, children } = part;
    return left >= 0 && typeof type === "string" && typeof props === "object" && props !== null && Array.isArray(children) && children.every((child) => isTree(child, level + 1));
  };
  return isTree(value, 1);
}
function uiTreeSize(tree) {
  if (typeof tree === "string")
    return 0;
  let size = 1;
  for (const child of tree.children)
    size += uiTreeSize(child);
  return size;
}

var CARD_COMPILE = {
  transforms: ["jsx", "typescript"],
  jsxRuntime: "classic",
  jsxPragma: "h",
  jsxFragmentPragma: "Fragment",
  production: true
};
function cardProgram(source) {
  const { statements, markup } = splitUi(source);
  if (markup.trim() === "")
    throw new Error("The card has no markup");
  return `function Card$() {
${statements}
return (<>
${markup}
</>);
}`;
}
function cardNames(source) {
  const named = uiComponentsNamed(source).filter((name) => /^[A-Z][A-Za-z0-9]*$/.test(name));
  return [...new Set([...Object.keys(UI_COMPONENTS), ...named])];
}
var CARD_RUNTIME = String.raw`
for (const name of ["fetch", "XMLHttpRequest", "WebSocket", "EventSource", "importScripts", "indexedDB", "caches",
  "Worker", "SharedWorker", "BroadcastChannel", "WebTransport", "Request", "Response", "navigator"]) {
  try { delete self[name]; } catch {}
  try { Object.defineProperty(self, name, { value: undefined, configurable: false, writable: false }); } catch {}
}
let program = null;
let hooks = [];
let at = 0;
let handles = [];
let pending = false;
const post = (message) => globalThis.__post(message);
const Fragment = "Fragment";
function h(type, props, ...children) {
  const all = { ...(props || {}), children };
  if (typeof type === "function") return type(all);
  return { $el: true, type, props: props || {}, children };
}
function useState(initial) {
  const index = at++;
  if (!(index in hooks)) hooks[index] = typeof initial === "function" ? initial() : initial;
  const set = (value) => {
    const next = typeof value === "function" ? value(hooks[index]) : value;
    if (Object.is(next, hooks[index])) return;
    hooks[index] = next;
    schedule();
  };
  return [hooks[index], set];
}
function useMemo(make, deps) {
  const index = at++;
  const last = hooks[index];
  if (last && deps && last.deps && deps.length === last.deps.length && deps.every((d, i) => Object.is(d, last.deps[i]))) {
    return last.value;
  }
  const value = make();
  hooks[index] = { value, deps };
  return value;
}
const useCallback = (fn, deps) => useMemo(() => fn, deps);
function useRef(value) {
  const index = at++;
  if (!(index in hooks)) hooks[index] = { current: value };
  return hooks[index];
}
function useEffect() {}
function schedule() {
  if (pending) return;
  pending = true;
  Promise.resolve().then(() => { pending = false; draw(); });
}
function flat(list, out) {
  for (const item of list) {
    if (Array.isArray(item)) flat(item, out);
    else if (item !== null && item !== undefined && item !== false && item !== true && item !== "") out.push(item);
  }
  return out;
}
function tree(node) {
  if (typeof node === "string") return node;
  if (typeof node === "number") return Number.isFinite(node) ? String(node) : "";
  if (!node || !node.$el) return "";
  const props = {};
  for (const key of Object.keys(node.props)) {
    if (key === "children" || key === "key") continue;
    props[key] = prop(node.props[key]);
  }
  const children = flat(node.children, []).map(tree).filter((child) => child !== "");
  if (node.type === "Fragment") return { type: "Fragment", props: {}, children };
  return { type: String(node.type), props, children };
}
function prop(value) {
  if (typeof value === "function") { handles.push(value); return { $handle: handles.length - 1 }; }
  if (Array.isArray(value)) return value.map(prop);
  if (value && typeof value === "object") {
    if (value.$el) return tree(value);
    const out = {};
    for (const key of Object.keys(value)) out[key] = prop(value[key]);
    return out;
  }
  if (typeof value === "number" && !Number.isFinite(value)) return null;
  return value === undefined ? null : value;
}
function draw() {
  at = 0;
  handles = [];
  try {
    post({ kind: "tree", tree: tree(program()) });
  } catch (error) {
    post({ kind: "error", message: String((error && error.message) || error) });
  }
}
const effect = (kind) => (value) => post({ kind: "effect", effect: kind, value: String(value) });
globalThis.__start = (code, names) => {
  try {
    const make = new Function("h", "Fragment", "useState", "useMemo", "useCallback", "useRef", "useEffect",
      "send", "copy", "open", ...names, code + "\nreturn Card$;");
    program = make(h, Fragment, useState, useMemo, useCallback, useRef, useEffect,
      effect("send"), effect("copy"), effect("open"), ...names);
  } catch (error) {
    post({ kind: "error", message: String((error && error.message) || error) });
    return;
  }
  draw();
};
globalThis.__call = (handle, args) => {
  const fn = handles[handle];
  try { if (fn) fn(...args); }
  catch (error) { post({ kind: "error", message: String((error && error.message) || error) }); }
  Promise.resolve().then(() => post({ kind: "idle" }));
};
`;
var WEB_CHART_COLORS = {
  series: ["var(--accent)", "var(--ok)", "var(--warn)", "var(--live)"],
  text: "var(--t1)",
  muted: "var(--t3)",
  grid: "var(--l3)",
  font: "var(--sans)"
};
var escapeXml = (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
function chartValueLabel(value, unit) {
  const abs = Math.abs(value);
  let text;
  if (abs >= 1e9)
    text = `${trim(value / 1e9)}B`;
  else if (abs >= 1e6)
    text = `${trim(value / 1e6)}M`;
  else if (abs >= 1e4)
    text = `${trim(value / 1000)}k`;
  else
    text = trim(value);
  if (!unit)
    return text;
  return "$€£¥".includes(unit) ? `${unit}${text}` : unit === "%" ? `${text}%` : `${text} ${unit}`;
}
function trim(value) {
  if (Number.isInteger(value))
    return String(value);
  return String(Math.abs(value) < 1 ? Number(value.toPrecision(2)) : Math.round(value * 100) / 100);
}
function niceStep(span) {
  if (span <= 0)
    return 1;
  const raw = span / 4;
  const power = 10 ** Math.floor(Math.log10(raw));
  for (const factor of [1, 2, 2.5, 5, 10])
    if (factor * power >= raw)
      return factor * power;
  return 10 * power;
}
function legendRange(series) {
  const shown = series.values.filter((v) => v !== null);
  return shown.length ? `${chartValueLabel(Math.min(...shown), series.unit)}–${chartValueLabel(Math.max(...shown), series.unit)}` : "";
}
function legendColumns(chart, width) {
  const half = (width - 80) / 2;
  const widest = Math.max(...chart.series.map((series) => 16 + 8 * series.name.length + 8 + 8 * legendRange(series).length));
  return widest <= half ? 2 : 1;
}
function nameLines(name, most) {
  const cut = (text) => text.length > most ? `${text.slice(0, most - 1).trimEnd()}…` : text;
  if (name.length <= most)
    return [name];
  const at = name.lastIndexOf(" ", most);
  return at <= 0 ? [cut(name)] : [name.slice(0, at), cut(name.slice(at + 1))];
}
function layout(chart, options) {
  var _a;
  var _b, _c;
  const width = (_b = options.width) !== null && _b !== undefined ? _b : 480;
  const values = chart.series.flatMap((s) => s.values.filter((v) => v !== null));
  const unit = chart.series.length === 1 ? (_a = chart.series[0]) === null || _a === undefined ? undefined : _a.unit : undefined;
  const low = Math.min(0, ...values);
  const high = Math.max(0, ...values);
  const step = niceStep(high - low);
  const top = Math.ceil(high / step) * step || step;
  const bottom = Math.floor(low / step) * step;
  const ticks = [];
  for (let tick = bottom;tick <= top + step / 2; tick += step)
    ticks.push(Math.round(tick * 1e6) / 1e6);
  const tickLabels = ticks.map((tick) => chartValueLabel(tick, unit));
  const left = 12 + 7.5 * Math.max(...tickLabels.map((label) => label.length));
  const plotRight = width - 8;
  const slot = (plotRight - left) / chart.labels.length;
  const longest = Math.min(14, Math.max(...chart.labels.map((label) => label.length)));
  let every = 1;
  while (every < chart.labels.length && (slot * every - 8) / 8 < Math.min(8, longest))
    every++;
  const fits = Math.max(3, Math.floor((slot * every - 8) / 8));
  const names = chart.labels.map((label, row) => row % every === 0 ? nameLines(label, fits) : []);
  const secondLine = names.some((lines) => lines.length > 1) ? 15 : 0;
  const columns = legendColumns(chart, width);
  const legend = chart.series.length > 1 ? 24 * Math.ceil(chart.series.length / columns) : 0;
  const height = (_c = options.height) !== null && _c !== undefined ? _c : 220 + secondLine + legend;
  return {
    width,
    height,
    top,
    bottom,
    ticks,
    tickLabels,
    left,
    plotRight,
    plotBottom: height - 28 - secondLine - legend,
    slot,
    names,
    secondLine,
    columns
  };
}
function chartSize(chart, options = {}) {
  const { width, height } = layout(chart, options);
  return { width, height };
}
function chartSvg(chart, colors, options = {}) {
  var _a, _b;
  const { width, height, top, bottom, ticks, tickLabels, left, plotRight, plotBottom, slot, names, secondLine, columns } = layout(chart, options);
  const plotTop = 12;
  const y = (value) => plotBottom - (value - bottom) / (top - bottom) * (plotBottom - plotTop);
  const x = (index) => left + slot * (index + 0.5);
  const color = (index) => {
    var _a2;
    return (_a2 = colors.series[index % colors.series.length]) !== null && _a2 !== undefined ? _a2 : colors.text;
  };
  const parts = [];
  let delay = 0;
  parts.push(`<g class="vc-grid">`);
  for (const [index, tick] of ticks.entries()) {
    const at = y(tick).toFixed(1);
    parts.push(`<line x1="${left}" x2="${plotRight}" y1="${at}" y2="${at}" style="stroke:${colors.grid}" stroke-width="1"${tick === 0 ? "" : ' stroke-dasharray="2 3"'}/>`);
    parts.push(`<text class="vc-axis" style="--d:0;fill:${colors.muted}" x="${left - 6}" y="${at}" dy="0.32em" text-anchor="end">${escapeXml((_a = tickLabels[index]) !== null && _a !== undefined ? _a : "")}</text>`);
  }
  parts.push("</g>");
  delay = 150;
  const count = chart.labels.length * chart.series.length;
  const stagger = Math.min(70, 900 / Math.max(1, count));
  if (chart.kind === "bar") {
    const groupWidth = slot * 0.72;
    const barWidth = groupWidth / chart.series.length;
    for (let row = 0;row < chart.labels.length; row++) {
      for (const [index, series] of chart.series.entries()) {
        const value = series.values[row];
        if (value === null || value === undefined)
          continue;
        const x0 = x(row) - groupWidth / 2 + barWidth * index;
        const y0 = Math.min(y(value), y(0));
        const h = Math.abs(y(value) - y(0));
        parts.push(`<rect class="vc-bar" style="--d:${Math.round(delay)};fill:${color(index)}" x="${x0.toFixed(1)}" y="${y0.toFixed(1)}" width="${Math.max(1, barWidth - 2).toFixed(1)}" height="${Math.max(0.5, h).toFixed(1)}" rx="2"><title>${escapeXml(`${chart.labels[row]} · ${series.name}: ${chartValueLabel(value, series.unit)}`)}</title></rect>`);
        delay += stagger;
      }
    }
  } else {
    for (const [index, series] of chart.series.entries()) {
      const points = series.values.map((value, row) => value === null ? null : `${x(row).toFixed(1)},${y(value).toFixed(1)}`).filter((point) => point !== null);
      parts.push(`<polyline class="vc-line" style="--d:${Math.round(delay)};stroke:${color(index)}" pathLength="1" points="${points.join(" ")}" fill="none" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>`);
      for (const [row, value] of series.values.entries()) {
        if (value === null)
          continue;
        parts.push(`<circle class="vc-dot" style="--d:${Math.round(delay + 600 * ((row + 1) / series.values.length))};fill:${color(index)}" cx="${x(row).toFixed(1)}" cy="${y(value).toFixed(1)}" r="3"><title>${escapeXml(`${chart.labels[row]} · ${series.name}: ${chartValueLabel(value, series.unit)}`)}</title></circle>`);
      }
      delay += 250;
    }
    delay += 400;
  }
  for (const [row, lines] of names.entries()) {
    for (const [line, words] of lines.entries()) {
      parts.push(`<text class="vc-axis" style="--d:${Math.round(delay)};fill:${colors.muted}" x="${x(row).toFixed(1)}" y="${plotBottom + 18 + 15 * line}" text-anchor="middle">${escapeXml(words)}</text>`);
    }
  }
  delay += 150;
  if (chart.series.length > 1) {
    for (const [index, series] of chart.series.entries()) {
      const column = index % columns;
      const line = Math.floor(index / columns);
      const lx = left + column * ((plotRight - left) / columns);
      const ly = plotBottom + 40 + secondLine + line * 24;
      const range = legendRange(series);
      parts.push(`<g class="vc-key" style="--d:${Math.round(delay)}"><rect x="${lx}" y="${ly - 9}" width="10" height="10" rx="2" style="fill:${color(index)}"/><text x="${lx + 16}" y="${ly}" style="fill:${colors.text}">${escapeXml(series.name)}</text></g>`);
      parts.push(`<text class="vc-val" style="--d:${Math.round(delay + 120)};fill:${colors.muted}" x="${lx + 16 + 8 * series.name.length + 8}" y="${ly}">${escapeXml(range)}</text>`);
      delay += 180;
    }
  }
  const label = `Chart: ${chart.series.map((s) => s.name).join(", ")} by ${chart.labels.length} rows`;
  const style = options.staged ? `<style>${chartStageCss((_b = options.elapsedMs) !== null && _b !== undefined ? _b : 0)}</style>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" class="vc" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${escapeXml(label)}" font-family="${escapeXml(colors.font)}" font-size="13">${style}${parts.join("")}</svg>`;
}
function chartStageCss(elapsedMs, scope = "") {
  const at = (name) => `${scope}${name}`;
  const delay = `animation-delay:calc(var(--d) * 1ms - ${Math.max(0, Math.round(elapsedMs))}ms)`;
  return "@keyframes vc-fade{from{opacity:0}to{opacity:1}}" + "@keyframes vc-grow{from{transform:scaleY(0);transform-box:fill-box;transform-origin:bottom}to{transform:none;transform-box:fill-box;transform-origin:bottom}}" + "@keyframes vc-draw{0%{stroke-dasharray:1 1;stroke-dashoffset:1}99.9%{stroke-dasharray:1 1;stroke-dashoffset:0}100%{stroke-dasharray:none;stroke-dashoffset:0}}" + `${at(".vc-grid")}{animation:vc-fade .35s ease-out both}` + `${at(".vc-bar")}{animation:vc-grow .45s cubic-bezier(.2,.8,.2,1) both;${delay}}` + `${at(".vc-line")}{animation:vc-draw .9s ease-in-out both;${delay}}` + `${at(".vc-dot")},${at(".vc-axis")},${at(".vc-key")},${at(".vc-val")}{animation:vc-fade .3s ease-out both;${delay}}` + "@media (prefers-reduced-motion:reduce){*{animation:none!important}}";
}
var VISUAL_KINDS = ["mermaid", "svg", "ui", "widget"];
var MAX_VISUAL_INPUT = 512 * 1024;
var MERMAID_TYPES = [
  "flowchart",
  "graph",
  "sequenceDiagram",
  "classDiagram",
  "classDiagram-v2",
  "stateDiagram",
  "stateDiagram-v2",
  "erDiagram",
  "journey",
  "gantt",
  "pie",
  "quadrantChart",
  "requirementDiagram",
  "gitGraph",
  "C4Context",
  "C4Container",
  "C4Component",
  "C4Dynamic",
  "C4Deployment",
  "mindmap",
  "timeline",
  "sankey-beta",
  "sankey",
  "xychart-beta",
  "xychart",
  "block-beta",
  "block",
  "packet-beta",
  "packet",
  "kanban",
  "architecture-beta",
  "radar-beta",
  "treemap-beta",
  "zenuml"
];
function mermaidHasType(body) {
  let at = 0;
  while (at < body.length) {
    let end = body.indexOf(`
`, at);
    if (end === -1)
      end = body.length;
    const line = body.slice(at, end).trim();
    at = end + 1;
    if (line === "")
      continue;
    if (line.startsWith("---") || line.startsWith("%%{"))
      return true;
    if (line.startsWith("%%"))
      continue;
    const word = firstWord(line);
    return MERMAID_TYPES.includes(word);
  }
  return false;
}
function firstWord(line) {
  let end = 0;
  while (end < line.length && line.charCodeAt(end) > 32 && line[end] !== ";")
    end++;
  return line.slice(0, end);
}
function opener(line) {
  let indent = 0;
  while (indent < line.length && (line[indent] === " " || line[indent] === "\t"))
    indent++;
  const char = line[indent];
  if (char !== "`" && char !== "~")
    return null;
  let run = indent;
  while (line[run] === char)
    run++;
  if (run - indent < 3)
    return null;
  const info = line.slice(run).trim();
  if (char === "`" && info.includes("`"))
    return null;
  return { indent, marker: line.slice(indent, run), info };
}
function closes(line, marker) {
  const text = line.trim();
  if (text.length < marker.length || text[0] !== marker[0])
    return false;
  for (let i = 0;i < text.length; i++)
    if (text[i] !== marker[0])
      return false;
  return true;
}
function attribute(info, name) {
  const key = `${name}="`;
  let at = info.indexOf(key);
  while (at > 0 && info.charCodeAt(at - 1) > 32)
    at = info.indexOf(key, at + 1);
  if (at === -1)
    return;
  const from = at + key.length;
  const to = info.indexOf('"', from);
  return to === -1 ? undefined : info.slice(from, to);
}
function infoWords(info) {
  const eq = info.indexOf('="');
  if (eq === -1)
    return info.trim();
  const space = info.lastIndexOf(" ", eq);
  return space === -1 ? "" : info.slice(0, space).trim();
}
function kindOf(words) {
  const word = firstWord(words);
  const kind = VISUAL_KINDS.find((k) => k === word.toLowerCase());
  return kind ? { kind, rest: words.slice(word.length).trim() } : null;
}
function dedent(line, indent) {
  let cut = 0;
  while (cut < indent && cut < line.length && (line[cut] === " " || line[cut] === "\t"))
    cut++;
  return line.slice(cut);
}
function findVisualFences(text) {
  var _a;
  if (text.length > MAX_VISUAL_INPUT)
    return [];
  const found = [];
  let at = 0;
  while (at < text.length) {
    let lineEnd = text.indexOf(`
`, at);
    if (lineEnd === -1)
      lineEnd = text.length;
    const open = opener(text.slice(at, lineEnd));
    if (!open) {
      at = lineEnd + 1;
      continue;
    }
    const start = at;
    const lines = [];
    let closed = false;
    let next = lineEnd + 1;
    while (next < text.length) {
      let end2 = text.indexOf(`
`, next);
      if (end2 === -1)
        end2 = text.length;
      const line = text.slice(next, end2);
      next = end2 + 1;
      if (closes(line, open.marker)) {
        closed = true;
        break;
      }
      lines.push(line);
    }
    const end = Math.min(next, text.length);
    const kind = kindOf(infoWords(open.info));
    if (kind) {
      let body = lines.map((line) => dedent(line, open.indent)).join(`
`);
      if (kind.kind === "mermaid" && kind.rest && !mermaidHasType(body)) {
        body = `${kind.rest}
${body}`;
      }
      const libs = (_a = attribute(open.info, "libs")) === null || _a === undefined ? undefined : _a.toLowerCase().split(/[\s,]+/).filter((name) => name !== "");
      found.push(Object.assign(Object.assign({ kind: kind.kind, caption: attribute(open.info, "caption"), title: attribute(open.info, "title") }, libs === undefined || libs.length === 0 ? {} : { libs }), {
        body,
        start,
        end: closed && end > 0 && text[end - 1] === `
` ? end - 1 : end,
        closed
      }));
    }
    at = next > at ? next : text.length;
  }
  return found;
}
function repairVisualFences(text) {
  const fences = findVisualFences(text);
  if (fences.length === 0)
    return text;
  let out = "";
  let at = 0;
  for (const fence of fences) {
    out += text.slice(at, fence.start);
    const attrs = [
      fence.title === undefined ? "" : ` title="${fence.title}"`,
      fence.caption === undefined ? "" : ` caption="${fence.caption}"`,
      fence.libs === undefined ? "" : ` libs="${fence.libs.join(",")}"`
    ].join("");
    const marker = longestTicks(fence.body);
    out += `${marker}${fence.kind}${attrs}
${fence.body}${fence.body.endsWith(`
`) || fence.body === "" ? "" : `
`}${marker}`;
    at = fence.end;
    if (!fence.closed)
      out += `
`;
  }
  return out + text.slice(at);
}
function longestTicks(body) {
  let longest = 0;
  let run = 0;
  for (let i = 0;i < body.length; i++) {
    run = body[i] === "`" ? run + 1 : 0;
    if (run > longest)
      longest = run;
  }
  return "`".repeat(Math.max(3, longest + 1));
}
var FIGURE_MIN_HEIGHT = 200;
var FIGURE_MAX_HEIGHT = 800;
var clamp = (value) => Math.round(Math.min(FIGURE_MAX_HEIGHT, Math.max(FIGURE_MIN_HEIGHT, value)));
function svgSize(svg) {
  var _a, _b;
  const root = svg.indexOf("<svg");
  if (root === -1)
    return null;
  const end = svg.indexOf(">", root);
  if (end === -1)
    return null;
  const tag = svg.slice(root, end);
  const box = attributeValue(tag, "viewBox");
  if (box) {
    const parts = box.split(/[\s,]+/).filter(Boolean).map(Number);
    const width2 = parts[2];
    const height2 = parts[3];
    if (width2 && height2 && width2 > 0 && height2 > 0)
      return { width: width2, height: height2 };
  }
  const width = Number.parseFloat((_a = attributeValue(tag, "width")) !== null && _a !== undefined ? _a : "");
  const height = Number.parseFloat((_b = attributeValue(tag, "height")) !== null && _b !== undefined ? _b : "");
  return width > 0 && height > 0 ? { width, height } : null;
}
function attributeValue(tag, name) {
  let at = tag.indexOf(`${name}="`);
  while (at > 0 && tag.charCodeAt(at - 1) > 32)
    at = tag.indexOf(`${name}="`, at + 1);
  if (at === -1)
    return null;
  const from = at + name.length + 2;
  const to = tag.indexOf('"', from);
  return to === -1 ? null : tag.slice(from, to);
}
function contentLines(body) {
  let count = 0;
  let at = 0;
  while (at < body.length) {
    let end = body.indexOf(`
`, at);
    if (end === -1)
      end = body.length;
    const line = body.slice(at, end).trim();
    if (line && !line.startsWith("%%"))
      count++;
    at = end + 1;
  }
  return count;
}
function estimateFigureHeight(kind, body, width) {
  switch (kind) {
    case "svg": {
      const size = svgSize(body);
      if (size) {
        const shown = Math.min(width, size.width);
        return Math.round(Math.min(FIGURE_MAX_HEIGHT, Math.max(24, shown * size.height / size.width)));
      }
      return clamp(320);
    }
    case "mermaid": {
      const lines = contentLines(body);
      const sideways = /^(flowchart|graph)\s+(LR|RL)/m.test(body.slice(0, 200));
      return clamp(sideways ? 160 + 24 * Math.sqrt(lines) * 4 : 120 + 56 * Math.max(1, lines - 1));
    }
    case "ui":
      return clamp(64 + 40 * Math.max(1, uiComponentsNamed(body).length + countTags(body) / 2));
    case "widget":
      return clamp(360);
  }
}
function countTags(body) {
  var _a;
  let count = 0;
  let at = body.indexOf("<");
  while (at !== -1 && count < 200) {
    const next = (_a = body[at + 1]) !== null && _a !== undefined ? _a : "";
    if (next >= "A" && next <= "Z")
      count++;
    at = body.indexOf("<", at + 1);
  }
  return count;
}
function figureKey(kind, body) {
  let hash = 2166136261;
  const text = `${kind}
${body}`;
  for (let i = 0;i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return `${kind}-${hash.toString(36)}-${text.length.toString(36)}`;
}
function svgDataUrl(svg) {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
function mermaidConfig(theme) {
  return {
    startOnLoad: false,
    securityLevel: "strict",
    secure: [
      "secure",
      "securityLevel",
      "startOnLoad",
      "maxTextSize",
      "suppressErrorRendering",
      "maxEdges",
      "themeCSS",
      "fontFamily",
      "altFontFamily"
    ],
    suppressErrorRendering: true,
    maxTextSize: 1e5,
    htmlLabels: false,
    flowchart: { htmlLabels: false, useMaxWidth: false },
    sequence: { useMaxWidth: false },
    theme: "base",
    darkMode: theme.dark,
    fontFamily: theme.font,
    themeVariables: {
      darkMode: theme.dark,
      background: theme.background,
      fontFamily: theme.font,
      primaryColor: theme.surface,
      primaryTextColor: theme.text,
      primaryBorderColor: theme.border,
      secondaryColor: theme.surface,
      tertiaryColor: theme.background,
      lineColor: theme.muted,
      textColor: theme.text,
      mainBkg: theme.surface,
      nodeBorder: theme.border,
      clusterBkg: theme.background,
      clusterBorder: theme.border,
      edgeLabelBackground: theme.background,
      actorBkg: theme.surface,
      actorBorder: theme.border,
      actorTextColor: theme.text,
      noteBkgColor: theme.surface,
      noteTextColor: theme.text,
      noteBorderColor: theme.border
    }
  };
}
function fixMermaidRoot(svg) {
  const root = svg.indexOf("<svg");
  if (root === -1)
    return svg;
  const end = svg.indexOf(">", root);
  if (end === -1)
    return svg;
  const size = svgSize(svg);
  if (!size)
    return svg;
  let tag = svg.slice(root, end);
  tag = dropAttribute(tag, "width");
  tag = dropAttribute(tag, "height");
  tag = dropAttribute(tag, "style");
  tag += ` width="${Math.ceil(size.width)}" height="${Math.ceil(size.height)}"`;
  return svg.slice(0, root) + tag + svg.slice(end);
}
function sizedSvg(svg) {
  const root = svg.indexOf("<svg");
  if (root === -1)
    return svg;
  const end = svg.indexOf(">", root);
  if (end === -1)
    return svg;
  const tag = svg.slice(root, end);
  if (attributeValue(tag, "width") !== null && attributeValue(tag, "height") !== null)
    return svg;
  const size = svgSize(svg);
  if (!size)
    return svg;
  let fixed = dropAttribute(dropAttribute(tag, "width"), "height");
  const closing = fixed.endsWith("/") ? "/" : "";
  if (closing)
    fixed = fixed.slice(0, -1);
  fixed += ` width="${Math.ceil(size.width)}" height="${Math.ceil(size.height)}"${closing}`;
  return svg.slice(0, root) + fixed + svg.slice(end);
}
function dropAttribute(tag, name) {
  const at = tag.indexOf(` ${name}="`);
  if (at === -1)
    return tag;
  const to = tag.indexOf('"', at + name.length + 3);
  if (to === -1)
    return tag;
  return tag.slice(0, at) + tag.slice(to + 1);
}
function splitFigures(text, streaming) {
  var _a;
  var _b;
  let source = text;
  if (streaming)
    source = holdBackFenceStart(source);
  if (!source.includes("```") && !source.includes("~~~"))
    return [{ kind: "text", text: source }];
  const fences = findVisualFences(source);
  if (fences.length === 0)
    return [{ kind: "text", text: source }];
  const repaired = repairVisualFences(source);
  const segments = [];
  let at = 0;
  for (const [index, fence] of findVisualFences(repaired).entries()) {
    const before = repaired.slice(at, fence.start);
    if (before.trim() !== "")
      segments.push({ kind: "text", text: before });
    segments.push({
      kind: "figure",
      fence: Object.assign(Object.assign({}, fence), { closed: (_b = (_a = fences[index]) === null || _a === undefined ? undefined : _a.closed) !== null && _b !== undefined ? _b : fence.closed })
    });
    at = fence.end;
  }
  const after = repaired.slice(at);
  if (after.trim() !== "")
    segments.push({ kind: "text", text: after });
  return segments;
}
function holdBackFenceStart(text) {
  const lineStart = text.lastIndexOf(`
`) + 1;
  const line = text.slice(lineStart).trimStart();
  if (!line.startsWith("```") && !line.startsWith("~~~"))
    return text;
  let run = 0;
  while (line[run] === line[0])
    run++;
  const word = line.slice(run).trim().toLowerCase();
  if (word === "" || VISUAL_KINDS.some((kind) => kind.startsWith(word) || word.startsWith(kind))) {
    return text.slice(0, lineStart);
  }
  return text;
}
var STAGE_MAX_ELEMENTS = 300;
var SKIPPED = new Set([
  "defs",
  "marker",
  "clipPath",
  "mask",
  "pattern",
  "linearGradient",
  "radialGradient",
  "symbol",
  "filter",
  "title",
  "desc",
  "metadata",
  "foreignObject"
]);
var SHAPES = new Set(["rect", "circle", "ellipse", "polygon"]);
var EDGES = new Set(["path", "line", "polyline"]);
function attribute2(tag, name) {
  let at = tag.indexOf(`${name}=`);
  while (at !== -1) {
    const before = tag.charCodeAt(at - 1);
    const quote = tag[at + name.length + 1];
    if ((before === 32 || before === 9 || before === 10 || before === 13) && (quote === '"' || quote === "'")) {
      const from = at + name.length + 2;
      const to = tag.indexOf(quote, from);
      if (to === -1)
        return null;
      return { value: tag.slice(from, to), at: from };
    }
    at = tag.indexOf(`${name}=`, at + 1);
  }
  return null;
}
function classes(tag) {
  var _a;
  const value = (_a = attribute2(tag, "class")) === null || _a === undefined ? undefined : _a.value;
  return value ? value.split(/\s+/).filter(Boolean) : [];
}
function styleClasses(css, animated, dashed) {
  var _a;
  let at = 0;
  while (at < css.length) {
    const open = css.indexOf("{", at);
    if (open === -1)
      return;
    const close = css.indexOf("}", open);
    if (close === -1)
      return;
    const selector = css.slice(at, open);
    const body = css.slice(open + 1, close);
    if (selector.includes("@") || body.includes("{")) {
      at = open + 1;
      continue;
    }
    const animates = body.includes("animation") || body.includes("transform");
    const dashes = dashPattern(body);
    if (animates || dashes) {
      let dot = selector.indexOf(".");
      while (dot !== -1) {
        let end = dot + 1;
        while (end < selector.length && /[A-Za-z0-9_-]/.test((_a = selector[end]) !== null && _a !== undefined ? _a : ""))
          end++;
        const name = selector.slice(dot + 1, end);
        if (name) {
          if (animates)
            animated.add(name);
          if (dashes)
            dashed.add(name);
        }
        dot = selector.indexOf(".", end);
      }
    }
    at = close + 1;
  }
}
function dashPattern(declarations) {
  const at = declarations.indexOf("stroke-dasharray");
  if (at === -1)
    return false;
  const colon = declarations.indexOf(":", at);
  if (colon === -1)
    return false;
  let end = declarations.indexOf(";", colon);
  if (end === -1)
    end = declarations.length;
  const value = declarations.slice(colon + 1, end).replace("!important", "").trim();
  return value !== "0" && value !== "none" && value !== "";
}
function numberAttr(tag, name) {
  var _a;
  const value = (_a = attribute2(tag, name)) === null || _a === undefined ? undefined : _a.value;
  return value === undefined ? Number.NaN : Number(value);
}
function polylineLength(points) {
  var _a, _b, _c, _d;
  const numbers = points.split(/[\s,]+/).filter(Boolean).map(Number);
  if (numbers.length < 4 || numbers.some((n) => !Number.isFinite(n)))
    return Number.NaN;
  let length = 0;
  for (let i = 2;i + 1 < numbers.length; i += 2) {
    length += Math.hypot(((_a = numbers[i]) !== null && _a !== undefined ? _a : 0) - ((_b = numbers[i - 2]) !== null && _b !== undefined ? _b : 0), ((_c = numbers[i + 1]) !== null && _c !== undefined ? _c : 0) - ((_d = numbers[i - 1]) !== null && _d !== undefined ? _d : 0));
  }
  return length;
}
function tagEnd(svg, from) {
  let quote = "";
  for (let i = from;i < svg.length; i++) {
    const c = svg[i];
    if (quote) {
      if (c === quote)
        quote = "";
    } else if (c === '"' || c === "'")
      quote = c;
    else if (c === ">")
      return i;
  }
  return -1;
}
function stageSvg(svg, options = {}) {
  var _a, _b;
  var _c, _d, _e, _f, _g, _h, _j;
  if (svg.length > MAX_VISUAL_INPUT)
    return svg;
  const elapsed = Math.max(0, (_c = options.elapsedMs) !== null && _c !== undefined ? _c : 0);
  const marks = [];
  const animated = new Set;
  const dashed = new Set;
  const stack = [];
  let rootEnd = -1;
  let at = svg.indexOf("<");
  while (at !== -1) {
    if (svg.startsWith("<!--", at)) {
      const end2 = svg.indexOf("-->", at + 4);
      if (end2 === -1)
        return svg;
      at = svg.indexOf("<", end2 + 3);
      continue;
    }
    if (svg.startsWith("<![CDATA[", at)) {
      const end2 = svg.indexOf("]]>", at + 9);
      if (end2 === -1)
        return svg;
      at = svg.indexOf("<", end2 + 3);
      continue;
    }
    if (svg[at + 1] === "!" || svg[at + 1] === "?") {
      const end2 = svg.indexOf(">", at);
      if (end2 === -1)
        return svg;
      at = svg.indexOf("<", end2 + 1);
      continue;
    }
    const end = tagEnd(svg, at + 1);
    if (end === -1)
      return svg;
    if (svg[at + 1] === "/") {
      const name2 = svg.slice(at + 2, end).trim();
      let frame2 = stack.pop();
      while (frame2 && frame2.name !== name2)
        frame2 = stack.pop();
      at = svg.indexOf("<", end + 1);
      continue;
    }
    let nameEnd = at + 1;
    while (nameEnd < end && /[A-Za-z0-9:_-]/.test((_d = svg[nameEnd]) !== null && _d !== undefined ? _d : ""))
      nameEnd++;
    const name = svg.slice(at + 1, nameEnd);
    const tag = svg.slice(at, end);
    const selfClosing = svg[end - 1] === "/";
    const attrsEnd = selfClosing ? end - 1 : end;
    const parent = stack[stack.length - 1];
    if (rootEnd === -1) {
      if (name !== "svg")
        return svg;
      rootEnd = end + 1;
    }
    if (name === "style" || name === "script") {
      const close = svg.indexOf(`</${name}`, end + 1);
      if (close === -1)
        return svg;
      if (name === "style")
        styleClasses(svg.slice(end + 1, close), animated, dashed);
      at = svg.indexOf("<", close + 2);
      continue;
    }
    const frame = {
      name,
      skip: ((_e = parent === null || parent === undefined ? undefined : parent.skip) !== null && _e !== undefined ? _e : false) || SKIPPED.has(name),
      node: (_f = parent === null || parent === undefined ? undefined : parent.node) !== null && _f !== undefined ? _f : false,
      label: (_g = parent === null || parent === undefined ? undefined : parent.label) !== null && _g !== undefined ? _g : false,
      edge: (_h = parent === null || parent === undefined ? undefined : parent.edge) !== null && _h !== undefined ? _h : false
    };
    if (!frame.skip && !frame.label && at > 0) {
      const own = classes(tag);
      const style = attribute2(tag, "style");
      const transformed = attribute2(tag, "transform") !== null;
      const busy = style !== null && (style.value.includes("animation") || style.value.includes("transform")) || own.some((c) => animated.has(c));
      const mark = (role, extra = {}) => marks.push(Object.assign({ at: attrsEnd, role, styleAt: style ? at + style.at : -1 }, extra));
      if (busy) {} else if (name === "g") {
        if (!frame.node && own.some((c) => c === "node" || c === "cluster" || c === "actor")) {
          mark(transformed ? "fade" : "node");
          frame.node = true;
        } else if (own.includes("edgeLabel") || own.includes("edgeLabels") || own.includes("label")) {
          if (!frame.node) {
            mark("label");
            frame.label = true;
          }
        } else if (own.includes("edgePath"))
          frame.edge = true;
      } else if (name === "text") {
        mark("label");
        frame.label = true;
      } else if (!frame.node && SHAPES.has(name)) {
        mark(transformed ? "fade" : "node");
      } else if (!frame.node && EDGES.has(name)) {
        const fill = (_a = attribute2(tag, "fill")) === null || _a === undefined ? undefined : _a.value.trim();
        const dashedEdge = attribute2(tag, "stroke-dasharray") !== null || style !== null && dashPattern(style.value) || own.some((c) => dashed.has(c) || c.includes("dashed") || c.includes("dotted"));
        const filled = fill !== undefined && fill !== "none" && fill !== "transparent";
        const isEdge = frame.edge || own.includes("flowchart-link") || !filled;
        if (!isEdge)
          mark("fade");
        else if (dashedEdge)
          mark("fade");
        else if (name === "path")
          mark("edge", { pathLength: attribute2(tag, "pathLength") === null });
        else {
          const length = name === "line" ? Math.hypot(numberAttr(tag, "x2") - numberAttr(tag, "x1"), numberAttr(tag, "y2") - numberAttr(tag, "y1")) : polylineLength((_j = (_b = attribute2(tag, "points")) === null || _b === undefined ? undefined : _b.value) !== null && _j !== undefined ? _j : "");
          if (Number.isFinite(length) && length > 0)
            mark("line", { length: Math.round(length * 100) / 100 });
          else
            mark("fade");
        }
      }
    }
    if (!selfClosing)
      stack.push(frame);
    at = svg.indexOf("<", end + 1);
  }
  if (rootEnd === -1 || marks.length === 0)
    return svg;
  if (marks.length > STAGE_MAX_ELEMENTS) {
    return `${svg.slice(0, rootEnd)}<style>${KEYFRAMES}svg{animation:vs-f .6s ease-out ${-elapsed}ms both}${REDUCED}</style>${svg.slice(rootEnd)}`;
  }
  const delays = stageDelays(marks.map((m) => m.role));
  let out = "";
  let from = 0;
  const inserts = [];
  marks.forEach((m, index) => {
    var _a2;
    const delay = Math.round(((_a2 = delays[index]) !== null && _a2 !== undefined ? _a2 : 0) - elapsed);
    const vars = m.role === "line" ? `--vl:${m.length};` : "";
    const style = `animation-delay:${delay}ms;${vars}`;
    const role = { node: "n", fade: "f", edge: "e", line: "l", label: "t" }[m.role];
    const extra = m.pathLength ? ' pathLength="1"' : "";
    if (m.styleAt >= 0)
      inserts.push({ at: m.styleAt, text: style });
    inserts.push({
      at: m.at,
      text: ` data-vs="${role}"${extra}${m.styleAt >= 0 ? "" : ` style="${style}"`}`
    });
  });
  inserts.push({ at: rootEnd, text: `<style>${KEYFRAMES}${RULES}${REDUCED}</style>` });
  inserts.sort((a, b) => a.at - b.at);
  for (const insert of inserts) {
    out += svg.slice(from, insert.at) + insert.text;
    from = insert.at;
  }
  return out + svg.slice(from);
}
function stageDelays(roles) {
  const nodes = roles.filter((r) => r === "node" || r === "fade").length;
  const edges = roles.filter((r) => r === "edge" || r === "line").length;
  const labels = roles.filter((r) => r === "label").length;
  const nodeStep = nodes > 1 ? Math.min(70, 600 / (nodes - 1)) : 0;
  const edgeStep = edges > 1 ? Math.min(60, 600 / (edges - 1)) : 0;
  const labelStep = labels > 1 ? Math.min(40, 400 / (labels - 1)) : 0;
  const edgesStart = nodes > 0 ? (nodes - 1) * nodeStep + 300 : 0;
  const labelsStart = edges > 0 ? edgesStart + (edges - 1) * edgeStep + 350 : nodes > 0 ? edgesStart : 0;
  let node = 0;
  let edge = 0;
  let label = 0;
  return roles.map((role) => {
    if (role === "node" || role === "fade")
      return node++ * nodeStep;
    if (role === "edge" || role === "line")
      return edgesStart + edge++ * edgeStep;
    return labelsStart + label++ * labelStep;
  });
}
var KEYFRAMES = "@keyframes vs-n{0%{opacity:0;transform:scale(.92);transform-box:fill-box;transform-origin:center}100%{opacity:1;transform:none;transform-box:fill-box;transform-origin:center}}" + "@keyframes vs-f{0%{opacity:0}100%{opacity:1}}" + "@keyframes vs-e{0%{opacity:0;stroke-dasharray:1 1;stroke-dashoffset:1}1%{opacity:1}99.9%{stroke-dasharray:1 1;stroke-dashoffset:0}100%{opacity:1;stroke-dasharray:none;stroke-dashoffset:0}}" + "@keyframes vs-l{0%{opacity:0;stroke-dasharray:var(--vl) var(--vl);stroke-dashoffset:var(--vl)}1%{opacity:1}99.9%{stroke-dasharray:var(--vl) var(--vl);stroke-dashoffset:0}100%{opacity:1;stroke-dasharray:none;stroke-dashoffset:0}}";
var RULES = "[data-vs=n]{animation:vs-n .45s cubic-bezier(.2,.8,.2,1) both}" + "[data-vs=f],[data-vs=t]{animation:vs-f .4s ease-out both}" + "[data-vs=e],[data-vs=l]{animation:vs-e .5s ease-in-out both}" + "[data-vs=l]{animation-name:vs-l}";
var REDUCED = "@media (prefers-reduced-motion:reduce){*{animation:none!important}}";
var SUB = {
  "0": "₀",
  "1": "₁",
  "2": "₂",
  "3": "₃",
  "4": "₄",
  "5": "₅",
  "6": "₆",
  "7": "₇",
  "8": "₈",
  "9": "₉",
  "+": "₊",
  "-": "₋",
  "=": "₌",
  "(": "₍",
  ")": "₎",
  a: "ₐ",
  e: "ₑ",
  h: "ₕ",
  i: "ᵢ",
  j: "ⱼ",
  k: "ₖ",
  l: "ₗ",
  m: "ₘ",
  n: "ₙ",
  o: "ₒ",
  p: "ₚ",
  r: "ᵣ",
  s: "ₛ",
  t: "ₜ",
  u: "ᵤ",
  v: "ᵥ",
  x: "ₓ"
};
var SUP = {
  "0": "⁰",
  "1": "¹",
  "2": "²",
  "3": "³",
  "4": "⁴",
  "5": "⁵",
  "6": "⁶",
  "7": "⁷",
  "8": "⁸",
  "9": "⁹",
  "+": "⁺",
  "-": "⁻",
  "=": "⁼",
  "(": "⁽",
  ")": "⁾",
  a: "ᵃ",
  b: "ᵇ",
  c: "ᶜ",
  d: "ᵈ",
  e: "ᵉ",
  f: "ᶠ",
  g: "ᵍ",
  h: "ʰ",
  i: "ⁱ",
  j: "ʲ",
  k: "ᵏ",
  l: "ˡ",
  m: "ᵐ",
  n: "ⁿ",
  o: "ᵒ",
  p: "ᵖ",
  r: "ʳ",
  s: "ˢ",
  t: "ᵗ",
  u: "ᵘ",
  v: "ᵛ",
  w: "ʷ",
  x: "ˣ",
  y: "ʸ",
  z: "ᶻ",
  "*": "*",
  "′": "′"
};
var COMMANDS = {
  alpha: "α",
  beta: "β",
  gamma: "γ",
  delta: "δ",
  epsilon: "ε",
  varepsilon: "ε",
  zeta: "ζ",
  eta: "η",
  theta: "θ",
  vartheta: "ϑ",
  iota: "ι",
  kappa: "κ",
  lambda: "λ",
  mu: "μ",
  nu: "ν",
  xi: "ξ",
  pi: "π",
  rho: "ρ",
  sigma: "σ",
  tau: "τ",
  upsilon: "υ",
  phi: "φ",
  varphi: "φ",
  chi: "χ",
  psi: "ψ",
  omega: "ω",
  Gamma: "Γ",
  Delta: "Δ",
  Theta: "Θ",
  Lambda: "Λ",
  Xi: "Ξ",
  Pi: "Π",
  Sigma: "Σ",
  Phi: "Φ",
  Psi: "Ψ",
  Omega: "Ω",
  cdot: "·",
  times: "×",
  div: "÷",
  pm: "±",
  mp: "∓",
  le: "≤",
  leq: "≤",
  ge: "≥",
  geq: "≥",
  ne: "≠",
  neq: "≠",
  approx: "≈",
  sim: "∼",
  propto: "∝",
  equiv: "≡",
  infty: "∞",
  to: "→",
  rightarrow: "→",
  leftarrow: "←",
  Rightarrow: "⇒",
  partial: "∂",
  nabla: "∇",
  sum: "Σ",
  prod: "Π",
  int: "∫",
  degree: "°",
  circ: "°",
  prime: "′",
  hbar: "ħ",
  ell: "ℓ",
  ldots: "…",
  dots: "…",
  cdots: "⋯",
  quad: " ",
  qquad: "  ",
  ",": " ",
  ";": " ",
  "!": ""
};
function script(body, table, mark) {
  const chars = [...body];
  return chars.every((char) => table[char] !== undefined) ? chars.map((char) => table[char]).join("") : `${mark}(${body})`;
}
function mathText(tex) {
  let out = tex;
  out = out.replace(/\\[dt]?frac\{([^{}]*)\}\{([^{}]*)\}/g, "$1/$2");
  out = out.replace(/\\sqrt\{([^{}]*)\}/g, "√$1");
  out = out.replace(/\\(?:text|mathrm|mathbf|mathit|operatorname|textbf|textit|mathsf|boldsymbol)\{([^{}]*)\}/g, "$1");
  out = out.replace(/\\left|\\right/g, "");
  out = out.replace(/\\([A-Za-z]+)( ?)|\\([,;!])/g, (_whole, name, gap, mark) => {
    var _a, _b;
    const value = (_b = (_a = COMMANDS[name !== null && name !== undefined ? name : mark]) !== null && _a !== undefined ? _a : name) !== null && _b !== undefined ? _b : "";
    return value.length === 1 && value.toLowerCase() !== value.toUpperCase() ? value : value + gap;
  });
  out = out.replace(/_\{([^{}]*)\}|_(.)/g, (_whole, group, one) => {
    var _a;
    return script((_a = group !== null && group !== undefined ? group : one) !== null && _a !== undefined ? _a : "", SUB, "_");
  });
  out = out.replace(/\^\{([^{}]*)\}|\^(.)/g, (_whole, group, one) => {
    var _a;
    return script((_a = group !== null && group !== undefined ? group : one) !== null && _a !== undefined ? _a : "", SUP, "^");
  });
  return out.replace(/[{}]/g, "").replace(/\s+/g, " ").trim();
}
function plainMath(text) {
  var _a;
  const source = text.replace(/\\\((.+?)\\\)/g, (_whole, tex) => mathText(tex));
  const space = (char) => char === undefined || /\s/.test(char);
  let out = "";
  let at = 0;
  while (at < source.length) {
    const open = source.indexOf("$", at);
    if (open === -1)
      break;
    let close = -1;
    if (source[open - 1] !== "\\" && source[open + 1] !== "$" && !space(source[open + 1])) {
      const next = source.indexOf("$", open + 1);
      const line = source.indexOf(`
`, open + 1);
      if (next !== -1 && (line === -1 || next < line) && !space(source[next - 1]) && !/\d/.test((_a = source[next + 1]) !== null && _a !== undefined ? _a : "")) {
        close = next;
      }
    }
    if (close === -1) {
      out += source.slice(at, open + 1);
      at = open + 1;
      continue;
    }
    out += source.slice(at, open) + mathText(source.slice(open + 1, close));
    at = close + 1;
  }
  return out + source.slice(at);
}
var CHART_MAX_ROWS = 24;
var CHART_MAX_SERIES = 4;
var CURRENCY = "$€£¥";
var UNITS = [
  "%",
  "ms",
  "s",
  "m",
  "h",
  "k",
  "K",
  "M",
  "B",
  "x",
  "×",
  "GB",
  "MB",
  "KB",
  "TB",
  "pt",
  "px"
];
function readNumber(cell) {
  var _a;
  let text = stripEmphasis(cell.trim());
  if (text === "" || text.length > 40)
    return null;
  let unit;
  if (CURRENCY.includes((_a = text[0]) !== null && _a !== undefined ? _a : "")) {
    unit = text[0];
    text = text.slice(1).trim();
  }
  let digits = 0;
  let end = 0;
  if (text[end] === "-" || text[end] === "+" || text[end] === "−")
    end++;
  while (end < text.length) {
    const c = text.charCodeAt(end);
    if (c >= 48 && c <= 57)
      digits++;
    else if (text[end] !== "," && text[end] !== ".")
      break;
    end++;
  }
  if (digits === 0)
    return null;
  const number = Number(text.slice(0, end).replace("−", "-").replaceAll(",", ""));
  if (!Number.isFinite(number))
    return null;
  const rest = text.slice(end).trim();
  if (rest !== "") {
    if (unit !== undefined || !UNITS.includes(rest))
      return null;
    unit = rest;
  }
  return unit === undefined ? { value: number } : { value: number, unit };
}
function stripEmphasis(text) {
  let out = text;
  for (const mark of ["**", "__", "*", "_", "`"]) {
    if (out.length > mark.length * 2 && out.startsWith(mark) && out.endsWith(mark)) {
      out = out.slice(mark.length, -mark.length).trim();
    }
  }
  return out;
}
function plainWords(cell) {
  const linked = cell.replace(/!?\[([^\]\n]*)\]\((?:[^()\n]|\([^()\n]*\))*\)/g, "$1");
  return plainMath(stripEmphasis(linked.trim())).replace(/`([^`\n]+)`/g, "$1").replace(/\*\*(.+?)\*\*/g, "$1").replace(/__(.+?)__/g, "$1").replace(/~~(.+?)~~/g, "$1").replace(/(^|[^\w*])\*(?=\S)([^*\n]+?)\*(?!\w)/g, "$1$2").replace(/<br ?\/?>/gi, " ").trim();
}
var MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
function overTime(labels) {
  return labels.every((label) => {
    const text = label.trim().toLowerCase();
    if (/^(19|20)\d\d$/.test(text))
      return true;
    if (/^q[1-4]( (19|20)\d\d)?$/.test(text) || /^(19|20)\d\d q[1-4]$/.test(text))
      return true;
    if (/^(19|20)\d\d-\d\d(-\d\d)?$/.test(text))
      return true;
    return MONTHS.some((month) => text.startsWith(month)) && text.length <= 14;
  });
}
function tableChart(header, rows) {
  var _a, _b;
  if (rows.length < 2 || rows.length > CHART_MAX_ROWS || header.length < 2)
    return null;
  const numeric = [];
  let labelColumn = -1;
  for (let column = 0;column < header.length; column++) {
    let numbers = 0;
    let other = 0;
    for (const row of rows) {
      const cell = (_a = row[column]) !== null && _a !== undefined ? _a : "";
      if (cell.trim() === "" || cell.trim() === "-" || cell.trim() === "–")
        continue;
      if (readNumber(cell))
        numbers++;
      else
        other++;
    }
    if (numbers >= 2 && other === 0)
      numeric.push(column);
    else if (labelColumn === -1 && other > 0)
      labelColumn = column;
  }
  if (labelColumn === -1 && numeric[0] === 0 && overTime(rows.map((row) => {
    var _a2;
    return (_a2 = row[0]) !== null && _a2 !== undefined ? _a2 : "";
  }))) {
    labelColumn = (_b = numeric.shift()) !== null && _b !== undefined ? _b : 0;
  }
  if (labelColumn === -1 || numeric.length === 0 || numeric.length > CHART_MAX_SERIES)
    return null;
  const labels = rows.map((row) => {
    var _a2;
    return plainWords((_a2 = row[labelColumn]) !== null && _a2 !== undefined ? _a2 : "");
  });
  const series = numeric.map((column) => {
    var _a2;
    const read = rows.map((row) => {
      var _a3;
      return readNumber((_a3 = row[column]) !== null && _a3 !== undefined ? _a3 : "");
    });
    const units = new Set(read.flatMap((cell) => (cell === null || cell === undefined ? undefined : cell.unit) === undefined ? [] : [cell.unit]));
    const unit = units.size === 1 ? [...units][0] : undefined;
    return Object.assign({ name: plainWords((_a2 = header[column]) !== null && _a2 !== undefined ? _a2 : ""), values: read.map((cell) => {
      var _a3;
      return (_a3 = cell === null || cell === undefined ? undefined : cell.value) !== null && _a3 !== undefined ? _a3 : null;
    }) }, unit === undefined ? {} : { unit });
  });
  if (series.every((one) => one.values.every((value, index) => value === index + 1)))
    return null;
  return { kind: overTime(labels) ? "line" : "bar", labels, series };
}
export {
  uiTreeSize,
  uiComponentsNamed,
  tableChart,
  svgSize,
  svgDataUrl,
  stageSvg,
  stageDelays,
  splitUi,
  splitFigures,
  sizedSvg,
  repairVisualFences,
  readNumber,
  plainMath,
  mermaidHasType,
  mermaidConfig,
  isUiTree,
  isUiHandle,
  isUiComponent,
  fixMermaidRoot,
  findVisualFences,
  figureKey,
  estimateFigureHeight,
  chartValueLabel,
  chartSvg,
  chartStageCss,
  chartSize,
  cardProgram,
  cardNames,
  WEB_CHART_COLORS,
  VISUAL_KINDS,
  UI_COMPONENTS,
  STAGE_MAX_ELEMENTS,
  MAX_VISUAL_INPUT,
  FIGURE_MIN_HEIGHT,
  FIGURE_MAX_HEIGHT,
  CHART_MAX_SERIES,
  CHART_MAX_ROWS,
  CARD_RUNTIME,
  CARD_COMPILE
};
