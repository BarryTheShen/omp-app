/**
 * The build-up of a diagram drawn live (SVG or Mermaid's SVG): structure, then connections, then details.
 * 1. Nodes and containers (`rect`, `circle`, `ellipse`, `polygon`, Mermaid's `.node`, `.cluster`, `.actor`) fade and
 *    grow in, one after another in document order; an element with a `transform` attribute (every Mermaid node) only
 *    fades, since an animated transform would replace its placement.
 * 2. Edges (`path`, `line`, `polyline`, `.edgePath`, `.flowchart-link`) draw along their length (`pathLength="1"` on
 *    paths, the geometric length on lines and polylines); dashed edges only fade. An arrowhead appears with its edge.
 * 3. Text and labels fade in.
 *
 * The figure animates itself: a `<style>` and a `data-vs` attribute and an `animation-delay` per element are written
 * into the SVG's text, which the app then shows as an image. Nothing's geometry changes and every keyframe ends on the
 * element's own values, so the last frame is the unstaged figure. `<defs>`, `<marker>` and the like are left alone, as
 * are elements an inline style or a stylesheet rule already animates or transforms. Above
 * {@link STAGE_MAX_ELEMENTS} staged elements the whole figure fades instead. The scan is by `indexOf`, linear in the
 * input; input over {@link MAX_VISUAL_INPUT} or with a construct the scan cannot finish (an unclosed comment) is
 * returned as it is.
 */

import { MAX_VISUAL_INPUT } from "./fences";

export const STAGE_MAX_ELEMENTS = 300;

export interface StageOptions {
  /**
   * Milliseconds since the figure started building: delays are moved back by it, so a figure drawn again mid-build
   * (the streamed text replaced when the reply is saved) goes on where it was instead of starting over.
   */
  elapsedMs?: number;
}

type Role = "node" | "fade" | "edge" | "line" | "label";

interface Mark {
  /** Where the start tag's attributes end (before `/>` or `>`). */
  at: number;
  role: Role;
  /** Offset of an existing `style="` value's first character, to put the delay in front of. */
  styleAt: number;
  /** For `line` edges: their length. */
  length?: number;
  /** Whether a `pathLength="1"` goes in. */
  pathLength?: boolean;
}

interface Frame {
  name: string;
  /** Inside `<defs>`, `<marker>`…: nothing below is staged. */
  skip: boolean;
  /** Inside a staged node group: its shapes come with it, only its text is staged (as labels). */
  node: boolean;
  /** Inside a staged label group: everything comes with it. */
  label: boolean;
  /** Inside a Mermaid `.edgePath` group: its path is an edge. */
  edge: boolean;
}

const SKIPPED = new Set([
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
  "foreignObject",
]);
const SHAPES = new Set(["rect", "circle", "ellipse", "polygon"]);
const EDGES = new Set(["path", "line", "polyline"]);

/** The value of attribute `name` in a start tag's text, and where the value starts. */
function attribute(tag: string, name: string): { value: string; at: number } | null {
  let at = tag.indexOf(`${name}=`);
  while (at !== -1) {
    const before = tag.charCodeAt(at - 1);
    const quote = tag[at + name.length + 1];
    if (
      (before === 32 || before === 9 || before === 10 || before === 13) &&
      (quote === '"' || quote === "'")
    ) {
      const from = at + name.length + 2;
      const to = tag.indexOf(quote, from);
      if (to === -1) return null;
      return { value: tag.slice(from, to), at: from };
    }
    at = tag.indexOf(`${name}=`, at + 1);
  }
  return null;
}

function classes(tag: string): string[] {
  const value = attribute(tag, "class")?.value;
  return value ? value.split(/\s+/).filter(Boolean) : [];
}

/** The classes a stylesheet animates or transforms, and the ones it gives a dash pattern. */
function styleClasses(css: string, animated: Set<string>, dashed: Set<string>): void {
  let at = 0;
  while (at < css.length) {
    const open = css.indexOf("{", at);
    if (open === -1) return;
    const close = css.indexOf("}", open);
    if (close === -1) return;
    const selector = css.slice(at, open);
    const body = css.slice(open + 1, close);
    // `@keyframes x { 0% {…} }` and `@media … {` nest: their inner rules are read on as rules of their own.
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
        while (end < selector.length && /[A-Za-z0-9_-]/.test(selector[end] ?? "")) end++;
        const name = selector.slice(dot + 1, end);
        if (name) {
          if (animates) animated.add(name);
          if (dashes) dashed.add(name);
        }
        dot = selector.indexOf(".", end);
      }
    }
    at = close + 1;
  }
}

/** Whether declarations set a visible dash pattern (`stroke-dasharray` other than 0 or none). */
function dashPattern(declarations: string): boolean {
  const at = declarations.indexOf("stroke-dasharray");
  if (at === -1) return false;
  const colon = declarations.indexOf(":", at);
  if (colon === -1) return false;
  let end = declarations.indexOf(";", colon);
  if (end === -1) end = declarations.length;
  const value = declarations
    .slice(colon + 1, end)
    .replace("!important", "")
    .trim();
  return value !== "0" && value !== "none" && value !== "";
}

function numberAttr(tag: string, name: string): number {
  const value = attribute(tag, name)?.value;
  return value === undefined ? Number.NaN : Number(value);
}

function polylineLength(points: string): number {
  const numbers = points
    .split(/[\s,]+/)
    .filter(Boolean)
    .map(Number);
  if (numbers.length < 4 || numbers.some((n) => !Number.isFinite(n))) return Number.NaN;
  let length = 0;
  for (let i = 2; i + 1 < numbers.length; i += 2) {
    length += Math.hypot(
      (numbers[i] ?? 0) - (numbers[i - 2] ?? 0),
      (numbers[i + 1] ?? 0) - (numbers[i - 1] ?? 0),
    );
  }
  return length;
}

/** The end of a start tag starting at `from` (the index of its `>`), quotes respected; -1 when it never ends. */
function tagEnd(svg: string, from: number): number {
  let quote = "";
  for (let i = from; i < svg.length; i++) {
    const c = svg[i];
    if (quote) {
      if (c === quote) quote = "";
    } else if (c === '"' || c === "'") quote = c;
    else if (c === ">") return i;
  }
  return -1;
}

/** `svg` built up in stages (see the module's comment); the input as it is when it cannot be staged. */
export function stageSvg(svg: string, options: StageOptions = {}): string {
  if (svg.length > MAX_VISUAL_INPUT) return svg;
  const elapsed = Math.max(0, options.elapsedMs ?? 0);
  const marks: Mark[] = [];
  const animated = new Set<string>();
  const dashed = new Set<string>();
  const stack: Frame[] = [];
  let rootEnd = -1;
  let at = svg.indexOf("<");
  while (at !== -1) {
    if (svg.startsWith("<!--", at)) {
      const end = svg.indexOf("-->", at + 4);
      if (end === -1) return svg;
      at = svg.indexOf("<", end + 3);
      continue;
    }
    if (svg.startsWith("<![CDATA[", at)) {
      const end = svg.indexOf("]]>", at + 9);
      if (end === -1) return svg;
      at = svg.indexOf("<", end + 3);
      continue;
    }
    if (svg[at + 1] === "!" || svg[at + 1] === "?") {
      const end = svg.indexOf(">", at);
      if (end === -1) return svg;
      at = svg.indexOf("<", end + 1);
      continue;
    }
    const end = tagEnd(svg, at + 1);
    if (end === -1) return svg;
    if (svg[at + 1] === "/") {
      const name = svg.slice(at + 2, end).trim();
      let frame = stack.pop();
      while (frame && frame.name !== name) frame = stack.pop();
      at = svg.indexOf("<", end + 1);
      continue;
    }
    let nameEnd = at + 1;
    while (nameEnd < end && /[A-Za-z0-9:_-]/.test(svg[nameEnd] ?? "")) nameEnd++;
    const name = svg.slice(at + 1, nameEnd);
    const tag = svg.slice(at, end);
    const selfClosing = svg[end - 1] === "/";
    const attrsEnd = selfClosing ? end - 1 : end;
    const parent = stack[stack.length - 1];
    if (rootEnd === -1) {
      if (name !== "svg") return svg;
      rootEnd = end + 1;
    }
    if (name === "style" || name === "script") {
      const close = svg.indexOf(`</${name}`, end + 1);
      if (close === -1) return svg;
      if (name === "style") styleClasses(svg.slice(end + 1, close), animated, dashed);
      at = svg.indexOf("<", close + 2);
      continue;
    }
    const frame: Frame = {
      name,
      skip: (parent?.skip ?? false) || SKIPPED.has(name),
      node: parent?.node ?? false,
      label: parent?.label ?? false,
      edge: parent?.edge ?? false,
    };
    if (!frame.skip && !frame.label && at > 0) {
      const own = classes(tag);
      const style = attribute(tag, "style");
      const transformed = attribute(tag, "transform") !== null;
      const busy =
        (style !== null &&
          (style.value.includes("animation") || style.value.includes("transform"))) ||
        own.some((c) => animated.has(c));
      const mark = (role: Role, extra: Partial<Mark> = {}) =>
        marks.push({ at: attrsEnd, role, styleAt: style ? at + style.at : -1, ...extra });
      if (busy) {
        // Left as it is; its children are still looked at.
      } else if (name === "g") {
        if (!frame.node && own.some((c) => c === "node" || c === "cluster" || c === "actor")) {
          mark(transformed ? "fade" : "node");
          frame.node = true;
        } else if (
          own.includes("edgeLabel") ||
          own.includes("edgeLabels") ||
          own.includes("label")
        ) {
          // Inside a node its text is staged by itself, as a label of that node.
          if (!frame.node) {
            mark("label");
            frame.label = true;
          }
        } else if (own.includes("edgePath")) frame.edge = true;
      } else if (name === "text") {
        mark("label");
        frame.label = true;
      } else if (!frame.node && SHAPES.has(name)) {
        mark(transformed ? "fade" : "node");
      } else if (!frame.node && EDGES.has(name)) {
        const fill = attribute(tag, "fill")?.value.trim();
        const dashedEdge =
          attribute(tag, "stroke-dasharray") !== null ||
          (style !== null && dashPattern(style.value)) ||
          own.some((c) => dashed.has(c) || c.includes("dashed") || c.includes("dotted"));
        const filled = fill !== undefined && fill !== "none" && fill !== "transparent";
        const isEdge = frame.edge || own.includes("flowchart-link") || !filled;
        if (!isEdge) mark("fade");
        else if (dashedEdge) mark("fade");
        else if (name === "path")
          mark("edge", { pathLength: attribute(tag, "pathLength") === null });
        else {
          const length =
            name === "line"
              ? Math.hypot(
                  numberAttr(tag, "x2") - numberAttr(tag, "x1"),
                  numberAttr(tag, "y2") - numberAttr(tag, "y1"),
                )
              : polylineLength(attribute(tag, "points")?.value ?? "");
          if (Number.isFinite(length) && length > 0)
            mark("line", { length: Math.round(length * 100) / 100 });
          else mark("fade");
        }
      }
    }
    if (!selfClosing) stack.push(frame);
    at = svg.indexOf("<", end + 1);
  }
  if (rootEnd === -1 || marks.length === 0) return svg;
  if (marks.length > STAGE_MAX_ELEMENTS) {
    return `${svg.slice(0, rootEnd)}<style>${KEYFRAMES}svg{animation:vs-f .6s ease-out ${-elapsed}ms both}${REDUCED}</style>${svg.slice(rootEnd)}`;
  }
  const delays = stageDelays(marks.map((m) => m.role));
  let out = "";
  let from = 0;
  const inserts: { at: number; text: string }[] = [];
  marks.forEach((m, index) => {
    const delay = Math.round((delays[index] ?? 0) - elapsed);
    const vars = m.role === "line" ? `--vl:${m.length};` : "";
    const style = `animation-delay:${delay}ms;${vars}`;
    const role = { node: "n", fade: "f", edge: "e", line: "l", label: "t" }[m.role];
    const extra = m.pathLength ? ' pathLength="1"' : "";
    if (m.styleAt >= 0) inserts.push({ at: m.styleAt, text: style });
    inserts.push({
      at: m.at,
      text: ` data-vs="${role}"${extra}${m.styleAt >= 0 ? "" : ` style="${style}"`}`,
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

/** Each staged element's delay, in ms: nodes, then edges, then labels, the stagger capped so a figure takes ~1–2.5 s. */
export function stageDelays(roles: readonly Role[]): number[] {
  const nodes = roles.filter((r) => r === "node" || r === "fade").length;
  const edges = roles.filter((r) => r === "edge" || r === "line").length;
  const labels = roles.filter((r) => r === "label").length;
  const nodeStep = nodes > 1 ? Math.min(70, 600 / (nodes - 1)) : 0;
  const edgeStep = edges > 1 ? Math.min(60, 600 / (edges - 1)) : 0;
  const labelStep = labels > 1 ? Math.min(40, 400 / (labels - 1)) : 0;
  const edgesStart = nodes > 0 ? (nodes - 1) * nodeStep + 300 : 0;
  const labelsStart =
    edges > 0 ? edgesStart + (edges - 1) * edgeStep + 350 : nodes > 0 ? edgesStart : 0;
  let node = 0;
  let edge = 0;
  let label = 0;
  return roles.map((role) => {
    if (role === "node" || role === "fade") return node++ * nodeStep;
    if (role === "edge" || role === "line") return edgesStart + edge++ * edgeStep;
    return labelsStart + label++ * labelStep;
  });
}

const KEYFRAMES =
  "@keyframes vs-n{0%{opacity:0;transform:scale(.92);transform-box:fill-box;transform-origin:center}100%{opacity:1;transform:none;transform-box:fill-box;transform-origin:center}}" +
  "@keyframes vs-f{0%{opacity:0}100%{opacity:1}}" +
  "@keyframes vs-e{0%{opacity:0;stroke-dasharray:1 1;stroke-dashoffset:1}1%{opacity:1}99.9%{stroke-dasharray:1 1;stroke-dashoffset:0}100%{opacity:1;stroke-dasharray:none;stroke-dashoffset:0}}" +
  "@keyframes vs-l{0%{opacity:0;stroke-dasharray:var(--vl) var(--vl);stroke-dashoffset:var(--vl)}1%{opacity:1}99.9%{stroke-dasharray:var(--vl) var(--vl);stroke-dashoffset:0}100%{opacity:1;stroke-dasharray:none;stroke-dashoffset:0}}";
const RULES =
  "[data-vs=n]{animation:vs-n .45s cubic-bezier(.2,.8,.2,1) both}" +
  "[data-vs=f],[data-vs=t]{animation:vs-f .4s ease-out both}" +
  "[data-vs=e],[data-vs=l]{animation:vs-e .5s ease-in-out both}" +
  "[data-vs=l]{animation-name:vs-l}";
const REDUCED = "@media (prefers-reduced-motion:reduce){*{animation:none!important}}";
