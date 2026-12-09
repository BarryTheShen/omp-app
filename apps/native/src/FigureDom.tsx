"use dom";

/**
 * A figure of a reply (a diagram, an SVG, a card, a widget) or the chart under a table, drawn by the web app's own code
 * (`apps/ui/src/visuals`) in a web view of its own, an Expo DOM component as an opened tool step is (`ToolBody`): the
 * same placeholder while it streams, the same build-up when drawn live, the same sandbox for a card's program. Its
 * colours are the theme's (`webLook`), and its height goes back to the phone as it changes, so the chat's list makes room.
 */
import { chartSvg, type TableChart, type VisualFence } from "@omp-app/visuals";
import type { DOMProps } from "expo/dom";
import { useEffect, useRef } from "react";
import "../../ui/node_modules/katex/dist/katex.min.css";
import { WEB_CHART_COLORS } from "../../ui/src/vendor/collab-web/components/transcript/Markdown";
import "../../ui/src/vendor/collab-web/components/transcript/transcript.css";
import { Figure } from "../../ui/src/visuals/Figure";
import "./figureDom.css";

export default function FigureDom({
  fence,
  chart,
  streaming,
  look,
  onHeight,
}: {
  /** A figure's fence, or */
  fence?: VisualFence;
  /** the chart under a table. */
  chart?: TableChart;
  /** Its reply still streams: a figure first drawn now builds up. */
  streaming: boolean;
  /** CSS custom properties (`webLook`). */
  look: Readonly<Record<string, string>>;
  /** The view's height in points, each time it changes. */
  onHeight: (height: number) => Promise<void>;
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
    let last = -1;
    const measure = () => {
      const height = Math.ceil(element.getBoundingClientRect().height);
      if (height === last) return;
      last = height;
      void report.current(height);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={box} className="figure-dom tr-md">
      {fence !== undefined ? (
        <Figure fence={fence} streaming={streaming} />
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
