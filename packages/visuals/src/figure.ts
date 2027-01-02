/**
 * What every app needs around a figure: the height it reserves before it draws (so nothing below jumps), a key for
 * the height it had last time, Mermaid's settings, and the SVG as an image address. SVG from a reply is only ever shown
 * as an image (`data:image/svg+xml`), never put into the page.
 */

import type { VisualKind } from "./fences";
import { uiComponentsNamed } from "./ui";

/** Smallest and largest height a figure reserves before it draws, in points/pixels. */
export const FIGURE_MIN_HEIGHT = 200;
export const FIGURE_MAX_HEIGHT = 800;

const clamp = (value: number) =>
  Math.round(Math.min(FIGURE_MAX_HEIGHT, Math.max(FIGURE_MIN_HEIGHT, value)));

/** The `viewBox` (or `width`/`height`) of an SVG's root, read by `indexOf`. */
export function svgSize(svg: string): { width: number; height: number } | null {
  const root = svg.indexOf("<svg");
  if (root === -1) return null;
  const end = svg.indexOf(">", root);
  if (end === -1) return null;
  const tag = svg.slice(root, end);
  const box = attributeValue(tag, "viewBox");
  if (box) {
    const parts = box
      .split(/[\s,]+/)
      .filter(Boolean)
      .map(Number);
    const width = parts[2];
    const height = parts[3];
    if (width && height && width > 0 && height > 0) return { width, height };
  }
  const width = Number.parseFloat(attributeValue(tag, "width") ?? "");
  const height = Number.parseFloat(attributeValue(tag, "height") ?? "");
  return width > 0 && height > 0 ? { width, height } : null;
}

const PIXELS = /^\s*\d+(?:\.\d+)?(?:px)?\s*$/;

/**
 * The size an SVG shows at as an image: its root's own width and height in pixels, else the one `sizedSvg` gives it from
 * its `viewBox`. Null when the browser alone knows (a width in percent, no size at all).
 */
export function imageSize(svg: string): { width: number; height: number } | null {
  const root = svg.indexOf("<svg");
  const end = root === -1 ? -1 : svg.indexOf(">", root);
  if (end === -1) return null;
  const tag = svg.slice(root, end);
  const [wide, high] = [attributeValue(tag, "width"), attributeValue(tag, "height")];
  if (wide === null || high === null) {
    const size = svgSize(svg);
    return size && { width: Math.ceil(size.width), height: Math.ceil(size.height) };
  }
  if (!PIXELS.test(wide) || !PIXELS.test(high)) return null;
  const size = { width: Number.parseFloat(wide), height: Number.parseFloat(high) };
  return size.width > 0 && size.height > 0 ? size : null;
}

function attributeValue(tag: string, name: string): string | null {
  let at = tag.indexOf(`${name}="`);
  while (at > 0 && tag.charCodeAt(at - 1) > 32) at = tag.indexOf(`${name}="`, at + 1);
  if (at === -1) return null;
  const from = at + name.length + 2;
  const to = tag.indexOf('"', from);
  return to === -1 ? null : tag.slice(from, to);
}

/** Lines of a body that are not blank or comments. */
function contentLines(body: string): number {
  let count = 0;
  let at = 0;
  while (at < body.length) {
    let end = body.indexOf("\n", at);
    if (end === -1) end = body.length;
    const line = body.slice(at, end).trim();
    if (line && !line.startsWith("%%")) count++;
    at = end + 1;
  }
  return count;
}

/**
 * The height a figure reserves before it draws, at `width`: from an SVG's proportions, a Mermaid diagram's lines, a
 * card's components; an estimate is clamped to {@link FIGURE_MIN_HEIGHT}–{@link FIGURE_MAX_HEIGHT}. While a fence
 * streams, the app only ever grows what it reserved (`Math.max` with the last estimate).
 */
export function estimateFigureHeight(kind: VisualKind, body: string, width: number): number {
  switch (kind) {
    case "svg": {
      // A known size is drawn at most at its own width: the room is exactly its height there.
      const size = imageSize(body);
      if (size) return Math.round((Math.min(width, size.width) * size.height) / size.width);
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

function countTags(body: string): number {
  let count = 0;
  let at = body.indexOf("<");
  while (at !== -1 && count < 200) {
    const next = body[at + 1] ?? "";
    if (next >= "A" && next <= "Z") count++;
    at = body.indexOf("<", at + 1);
  }
  return count;
}

/** A short, stable key for a figure's source (FNV-1a), to keep the height it had last time. */
export function figureKey(kind: VisualKind, body: string): string {
  let hash = 0x811c9dc5;
  const text = `${kind}\n${body}`;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${kind}-${hash.toString(36)}-${text.length.toString(36)}`;
}

/** An SVG as an image address. */
export function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/** The colours a Mermaid diagram takes from the app's theme. */
export interface FigureTheme {
  dark: boolean;
  background: string;
  surface: string;
  text: string;
  muted: string;
  border: string;
  accent: string;
  font: string;
}

/** Mermaid's settings for a diagram shown as an image: strict, labels as SVG text, colours from the theme. */
export function mermaidConfig(theme: FigureTheme) {
  return {
    startOnLoad: false,
    securityLevel: "strict" as const,
    // What a diagram's own `%%{init: …}%%` may not set: Mermaid's own list, and what goes into the page as a style.
    secure: [
      "secure",
      "securityLevel",
      "startOnLoad",
      "maxTextSize",
      "suppressErrorRendering",
      "maxEdges",
      "themeCSS",
      "fontFamily",
      "altFontFamily",
    ],
    suppressErrorRendering: true,
    maxTextSize: 100_000,
    htmlLabels: false,
    flowchart: { htmlLabels: false, useMaxWidth: false },
    sequence: { useMaxWidth: false },
    theme: "base" as const,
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
      noteBorderColor: theme.border,
    },
  };
}

/**
 * Mermaid's SVG made to stand on its own as an image: its root's `width="100%"` and `max-width` style (which make it
 * sit in a corner of an image) replaced by the viewBox's size.
 */
export function fixMermaidRoot(svg: string): string {
  const root = svg.indexOf("<svg");
  if (root === -1) return svg;
  const end = svg.indexOf(">", root);
  if (end === -1) return svg;
  const size = svgSize(svg);
  if (!size) return svg;
  let tag = svg.slice(root, end);
  tag = dropAttribute(tag, "width");
  tag = dropAttribute(tag, "height");
  tag = dropAttribute(tag, "style");
  tag += ` width="${Math.ceil(size.width)}" height="${Math.ceil(size.height)}"`;
  return svg.slice(0, root) + tag + svg.slice(end);
}

/**
 * An SVG given a size of its own when its root has only a `viewBox`: as an image, such an SVG has no width and draws at
 * none. A root with its own width and height is left as it is.
 */
export function sizedSvg(svg: string): string {
  const root = svg.indexOf("<svg");
  if (root === -1) return svg;
  const end = svg.indexOf(">", root);
  if (end === -1) return svg;
  const tag = svg.slice(root, end);
  if (attributeValue(tag, "width") !== null && attributeValue(tag, "height") !== null) return svg;
  const size = svgSize(svg);
  if (!size) return svg;
  let fixed = dropAttribute(dropAttribute(tag, "width"), "height");
  const closing = fixed.endsWith("/") ? "/" : "";
  if (closing) fixed = fixed.slice(0, -1);
  fixed += ` width="${Math.ceil(size.width)}" height="${Math.ceil(size.height)}"${closing}`;
  return svg.slice(0, root) + fixed + svg.slice(end);
}

function dropAttribute(tag: string, name: string): string {
  const at = tag.indexOf(` ${name}="`);
  if (at === -1) return tag;
  const to = tag.indexOf('"', at + name.length + 3);
  if (to === -1) return tag;
  return tag.slice(0, at) + tag.slice(to + 1);
}
