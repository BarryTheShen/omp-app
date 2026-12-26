"use dom";

/**
 * A figure of a reply (a diagram, an SVG, a card, a widget) or the chart under a table, drawn by the web app's own code
 * (`apps/ui/src/visuals`) in a web view of its own, an Expo DOM component as an opened tool step is (`ToolBody`): the
 * same placeholder while it streams, the same build-up when drawn live, the same sandbox for a card's program. Its
 * colours are the theme's (`webLook`), and its height goes back to the phone as it changes, so the chat's list makes
 * room (`figureHeights.ts`). The list shows one figure after another in the same view: each begins afresh in it.
 */
import { chartSvg, type TableChart, type VisualFence, WEB_CHART_COLORS } from "@omp-app/visuals";
import type { DOMProps } from "expo/dom";
import { useEffect, useRef } from "react";
import "../../ui/node_modules/katex/dist/katex.min.css";
import "../../ui/src/vendor/collab-web/components/transcript/transcript.css";
import { Figure } from "../../ui/src/visuals/Figure";
import "./figureDom.css";
import type { FigureReport } from "./figureHeights";

/**
 * What this page may load: itself and what it holds. On the web the server says so with the page (`PAGE_LOADS`); this one
 * comes from the phone. A diagram names addresses of the model's choosing, and drawing it asked for them.
 */
const rule = document.createElement("meta");
rule.httpEquiv = "Content-Security-Policy";
rule.content =
  "img-src data: blob:; style-src 'self' 'unsafe-inline' file:; font-src 'self' data: blob: file:; frame-src 'none'; object-src 'none'";
document.head.append(rule);

export default function FigureDom({
  figure,
  fence,
  chart,
  streaming,
  look,
  onHeight,
}: {
  /** Its name (`figureId`), for what is told of it. */
  figure: string;
  /** A figure's fence, or */
  fence?: VisualFence;
  /** the chart under a table. */
  chart?: TableChart;
  /** Its reply still streams: a figure first drawn now builds up. */
  streaming: boolean;
  /** CSS custom properties (`webLook`). */
  look: Readonly<Record<string, string>>;
  /** The view's height in points, each time it changes, and whether the figure is drawn. */
  onHeight: (report: FigureReport) => Promise<void>;
  dom?: DOMProps;
}) {
  const box = useRef<HTMLDivElement>(null);
  const report = useRef(onHeight);
  report.current = onHeight;
  useEffect(() => {
    const root = document.documentElement;
    for (const [property, value] of Object.entries(look)) root.style.setProperty(property, value);
  }, [look]);
  useEffect(() => {
    const element = box.current;
    if (element === null) return;
    let last: FigureReport | null = null;
    const measure = () => {
      const height = Math.ceil(element.getBoundingClientRect().height);
      const drawn =
        element.querySelector('[aria-busy="true"]') === null &&
        Array.from(element.querySelectorAll("img")).every((image) => image.complete);
      if (last?.height === height && last.drawn === drawn) return;
      last = { figure, height, drawn };
      void report.current(last);
    };
    const sizes = new ResizeObserver(measure);
    sizes.observe(element);
    // Drawn at the very height it was given: no size changes then.
    const parts = new MutationObserver(measure);
    parts.observe(element, {
      attributeFilter: ["aria-busy"],
      attributes: true,
      childList: true,
      subtree: true,
    });
    element.addEventListener("load", measure, true);
    measure();
    return () => {
      sizes.disconnect();
      parts.disconnect();
      element.removeEventListener("load", measure, true);
    };
  }, [figure]);
  return (
    <div ref={box} className="figure-dom tr-md">
      {fence !== undefined ? (
        <Figure key={figure} fence={fence} streaming={streaming} />
      ) : chart !== undefined ? (
        <figure
          className="tr-chart"
          // biome-ignore lint/security/noDangerouslySetInnerHtml: drawn by the app's own chart code, every label escaped
          dangerouslySetInnerHTML={{ __html: chartSvg(chart, WEB_CHART_COLORS) }}
        />
      ) : null}
    </div>
  );
}
