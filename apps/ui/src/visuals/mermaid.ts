import { type FigureTheme, fixMermaidRoot, mermaidConfig } from "@omp-app/visuals";

/**
 * Mermaid diagrams drawn to SVG text in the page, one at a time (Mermaid keeps global settings), with Mermaid loaded
 * the first time a reply holds a diagram. Kept by theme and source, so a diagram drawn again costs nothing.
 */

type Mermaid = typeof import("mermaid")["default"];

let loading: Promise<Mermaid> | null = null;
let queue: Promise<unknown> = Promise.resolve();
let counter = 0;
const drawn = new Map<string, Promise<string>>();

function load(): Promise<Mermaid> {
  loading ??= import("mermaid").then((module) => module.default);
  return loading;
}

/** The theme's colours, read from the page's tokens where `element` sits. */
export function figureTheme(element: Element): FigureTheme {
  const style = getComputedStyle(element);
  const token = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
  return {
    dark: style.colorScheme.includes("dark"),
    background: token("--card", "#161619"),
    surface: token("--raise", "#1d1d21"),
    text: token("--t1", "#ededed"),
    muted: token("--t3", "#8a8a92"),
    border: token("--t4", "#55555c"),
    accent: token("--accent", "#5a8cff"),
    font: token("--sans", "system-ui, sans-serif"),
  };
}

/** The diagram as SVG text (rejects with Mermaid's message when it cannot be drawn). */
export function renderMermaid(body: string, theme: FigureTheme): Promise<string> {
  const key = `${JSON.stringify(theme)}\n${body}`;
  const known = drawn.get(key);
  if (known) return known;
  const result = queue.then(async () => {
    const mermaid = await load();
    mermaid.initialize(mermaidConfig(theme));
    counter += 1;
    const { svg } = await mermaid.render(`omp-figure-${counter}`, body);
    return fixMermaidRoot(svg);
  });
  queue = result.catch(() => undefined);
  drawn.set(key, result);
  if (drawn.size > 64) drawn.delete(drawn.keys().next().value as string);
  result.catch(() => drawn.delete(key));
  return result;
}
