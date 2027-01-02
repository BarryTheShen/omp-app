import {
  estimateFigureHeight,
  figureKey,
  imageSize,
  sizedSvg,
  stageSvg,
  svgDataUrl,
  uiComponentsNamed,
  type VisualFence,
} from "@omp-app/visuals";
import { type ReactNode, use, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLatePart } from "../stillText";
import { CodeCopyContext } from "../vendor/collab-web/components/transcript/Markdown";
import { figureHeights, themeNow } from "./figureHeights";
import { buildElapsed, notePlaceholder } from "./live";
import { followFigureTheme, renderMermaid } from "./mermaid";
import { UiCard } from "./UiCard";
import { Widget } from "./Widget";
import "./visuals.css";

/**
 * A figure a reply wrote (a ` ```mermaid `, ` ```svg `, ` ```ui ` or ` ```widget ` fence), drawn in the reading flow.
 * - Its source never shows there: while the fence streams, a placeholder holds the room it will take ("Drawing…",
 *   "Building…"); the source is behind the `</>` button and in the full-screen viewer.
 * - Diagrams are images (`data:image/svg+xml`), never SVG put into the page; one drawn live builds up in stages
 *   (`stageSvg`), else it shows finished (`buildElapsed`).
 * - The room it reserves is the height it had last time (`figureHeights`), else an estimate from the source, and only
 *   grows while the fence streams. Drawn higher or lower than that, it moves nothing that is read (`useLatePart`).
 * - A figure that cannot be drawn says so in one line, its source a click away.
 */
export function Figure({
  fence,
  streaming,
  place,
  onOpen,
}: {
  fence: VisualFence;
  streaming: boolean;
  /** Where it stands in the chat (`UiCard`). */
  place?: string | undefined;
  /**
   * Opens a drawn diagram large (the page's viewer, `FigureViewer`); without it (the phone app's web view, which has
   * the page's components but not its dialogs) the image is not a button.
   */
  onOpen?: (shown: { src: string; label: string; source: string }) => void;
}): ReactNode {
  const key = useMemo(() => figureKey(fence.kind, fence.body), [fence.kind, fence.body]);
  const [source, setSource] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  const height = useReservedHeight(fence, key, frame);
  useLatePart(frame);
  const label = fence.title ?? fence.caption ?? FIGURE_NAMES[fence.kind];
  let body: ReactNode;
  const drawn = useDrawnSvg(fence, key, streaming, frame);
  if (!fence.closed) {
    notePlaceholder(fence.kind, fence.body);
    body = <Placeholder height={height} kind={fence.kind} body={fence.body} />;
  } else if (fence.kind === "ui") {
    body = (
      <UiCard
        source={fence.body}
        figureKey={key}
        place={place}
        streaming={streaming}
        reserved={height}
      />
    );
  } else if (fence.kind === "widget") {
    body = (
      <Widget
        source={fence.body}
        libs={fence.libs}
        reserved={height}
        title={label}
        streaming={streaming}
      />
    );
  } else if (drawn.kind === "drawing") {
    body = <Placeholder height={height} kind={fence.kind} body={fence.body} />;
  } else if (drawn.kind === "failed") {
    body = <Failed shown={source} onShow={() => setSource((shown) => !shown)} />;
  } else {
    const { size } = drawn;
    const shown = (
      <img
        src={drawn.src}
        alt={label}
        // Its own room before the browser has read it: an image without one is no pixel high for a moment.
        style={
          size === null
            ? { minHeight: height }
            : { width: size.width, aspectRatio: `${size.width} / ${size.height}` }
        }
        onLoad={(event) => event.currentTarget.style.removeProperty("min-height")}
        onError={drawn.retry}
        draggable={false}
      />
    );
    const src = drawn.src;
    body =
      onOpen === undefined ? (
        <div className="vf-open">{shown}</div>
      ) : (
        <button
          type="button"
          className="vf-open"
          onClick={() => onOpen({ src, label, source: fence.body })}
          aria-label={`Open ${label}`}
        >
          {shown}
        </button>
      );
  }
  return (
    <figure className="vf" data-kind={fence.kind} data-figure={key}>
      <div className="vf-frame" ref={frame}>
        {body}
        {fence.closed ? (
          <button
            type="button"
            className="vf-source-button"
            aria-label="Show the source"
            aria-pressed={source}
            title="Source"
            onClick={() => setSource((shown) => !shown)}
          >
            {"</>"}
          </button>
        ) : null}
      </div>
      {source ? <SourceBlock source={fence.body} /> : null}
      {fence.caption ? <figcaption>{fence.caption}</figcaption> : null}
    </figure>
  );
}

const FIGURE_NAMES = {
  mermaid: "Diagram",
  svg: "Figure",
  ui: "Card",
  widget: "Interactive figure",
} as const;

function useReservedHeight(
  fence: VisualFence,
  key: string,
  frame: React.RefObject<HTMLDivElement | null>,
): number {
  const [width, setWidth] = useState(600);
  const grown = useRef(0);
  useLayoutEffect(() => {
    const measured = frame.current?.clientWidth;
    if (measured && Math.abs(measured - width) > 8) setWidth(measured);
  });
  // Each time it is drawn at another height: the last one is its own.
  useEffect(() => {
    const element = frame.current;
    if (element === null || !fence.closed) return;
    const drawn = new ResizeObserver(() => {
      if (element.querySelector('[aria-busy="true"]') !== null) return;
      figureHeights.set(key, element.clientWidth, themeNow(), element.offsetHeight);
    });
    drawn.observe(element);
    return () => drawn.disconnect();
  }, [key, fence.closed, frame]);
  const known = figureHeights.get(key, width, themeNow());
  const estimate = known ?? estimateFigureHeight(fence.kind, fence.body, width);
  // While a fence streams its room only grows, except an SVG's once its own size is known: that is its exact height.
  const exact = fence.kind === "svg" && imageSize(fence.body) !== null;
  const height = fence.closed || exact ? estimate : Math.max(grown.current, estimate);
  grown.current = height;
  return height;
}

type Drawn =
  | { kind: "drawing" }
  | { kind: "failed" }
  | {
      kind: "drawn";
      src: string;
      /** As it shows; null when the browser alone knows. */
      size: { readonly width: number; readonly height: number } | null;
      retry: () => void;
    };

/** A diagram's image: Mermaid's SVG or the reply's own, staged when drawn live. */
function useDrawnSvg(
  fence: VisualFence,
  key: string,
  streaming: boolean,
  frame: React.RefObject<HTMLDivElement | null>,
): Drawn {
  const wanted = fence.closed && (fence.kind === "mermaid" || fence.kind === "svg");
  const [svg, setSvg] = useState<
    { key: string; text: string } | { key: string; failed: true } | null
  >(null);
  const [plain, setPlain] = useState(false);
  useEffect(() => {
    if (!wanted) return;
    if (fence.kind === "svg") {
      const text = fence.body.trim();
      setSvg(
        text.startsWith("<svg") || text.startsWith("<?xml")
          ? { key, text: sizedSvg(text) }
          : { key, failed: true },
      );
      return;
    }
    let alive = true;
    const element = frame.current ?? document.documentElement;
    let latest: Promise<string> | undefined;
    const stop = followFigureTheme(element, (theme) => {
      const drawing = renderMermaid(fence.body, theme);
      latest = drawing;
      drawing.then(
        (text) => alive && latest === drawing && setSvg({ key, text }),
        () => alive && latest === drawing && setSvg({ key, failed: true }),
      );
    });
    return () => {
      alive = false;
      stop();
    };
  }, [wanted, fence.kind, fence.body, key, frame]);
  const size = useMemo(() => (svg !== null && "text" in svg ? imageSize(svg.text) : null), [svg]);
  const elapsed = useMemo(
    () =>
      svg !== null && "text" in svg ? buildElapsed(key, fence.kind, fence.body, streaming) : null,
    [svg, key, fence.kind, fence.body, streaming],
  );
  if (!wanted || svg === null || svg.key !== key) return { kind: "drawing" };
  if ("failed" in svg) return { kind: "failed" };
  const staged = elapsed !== null && !plain;
  return {
    kind: "drawn",
    src: svgDataUrl(staged ? stageSvg(svg.text, { elapsedMs: elapsed }) : svg.text),
    size,
    // A staged figure that does not load is shown once as it came; one that does not load as it came failed.
    retry: () => (staged ? setPlain(true) : setSvg({ key, failed: true })),
  };
}

function Placeholder({
  height,
  kind,
  body,
}: {
  height: number;
  kind: VisualFence["kind"];
  body: string;
}): ReactNode {
  const named = kind === "ui" ? uiComponentsNamed(body).slice(0, 4) : [];
  const words =
    kind === "ui"
      ? `Building…${named.length ? ` ${named.join(", ")}` : ""}`
      : kind === "widget"
        ? "Preparing…"
        : "Loading…";
  return (
    <div className="vf-placeholder" style={{ height }} aria-busy="true">
      <span>{words}</span>
    </div>
  );
}

function Failed({ shown, onShow }: { shown: boolean; onShow: () => void }): ReactNode {
  return (
    <div className="vf-failed" role="note">
      <span>Could not display this figure.</span>
      <button type="button" onClick={onShow} aria-pressed={shown}>
        {shown ? "Hide source" : "Show source"}
      </button>
    </div>
  );
}

/** A figure's source with Copy (under the figure, and in the page's viewer). */
export function SourceBlock({ source }: { source: string }): ReactNode {
  const copy = use(CodeCopyContext);
  const [copied, setCopied] = useState<string | null>(null);
  return (
    <div className="vf-source">
      <button
        type="button"
        className="vf-copy"
        onClick={() => {
          const said = (words: string) => {
            setCopied(words);
            window.setTimeout(() => setCopied(null), 1500);
          };
          copy(source).then(
            () => said("Copied"),
            () => said("Could not copy"),
          );
        }}
      >
        {copied ?? "Copy"}
      </button>
      <pre>
        <code>{source}</code>
      </pre>
    </div>
  );
}
