import {
  chartSvg,
  isUiComponent,
  isUiHandle,
  isUiTree,
  type TableChart,
  type UiProp,
  type UiReply,
  type UiTree,
  WEB_CHART_COLORS,
} from "@omp-app/visuals";
import katex from "katex";
import {
  ArrowRight,
  Check,
  CircleAlert,
  Clock,
  Cpu,
  Database,
  File,
  Folder,
  Info,
  Link,
  type LucideIcon,
  Star,
  TriangleAlert,
  User,
  X,
  Zap,
} from "lucide-react";
import {
  type CSSProperties,
  createContext,
  type ReactNode,
  use,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { asksTooMuch } from "../vendor/collab-web/components/transcript/formula";
import { CodeCopyContext } from "../vendor/collab-web/components/transcript/Markdown";
import { rememberHeight } from "./Figure";
import { buildElapsed } from "./live";
import { type CardRun, compileCard, runCard } from "./sandbox";
import { usedCards } from "./usedCards";

/**
 * What a card may do beyond drawing, each only for the reader's latest click on it, once, within {@link GESTURE_MS}: put
 * words in the chat's message box (`send`: the reader sends them, as anything in a bubble is what they typed), copy, open
 * an http(s) address. A letter typed in it or a slider moved is no such click. Without a box (Markdown outside a chat)
 * `send` copies.
 */
export const CardEffectsContext = createContext<{ send: (text: string) => void } | null>(null);

const GESTURE_MS = 2000;

type State =
  | { kind: "starting" }
  | { kind: "drawn"; tree: UiTree }
  | { kind: "failed"; message: string; last: UiTree | null };

/** A ` ```ui ` card: its program in the sandbox, its tree drawn with the app's own components. */
export function UiCard({
  source,
  figureKey,
  place,
  streaming,
  reserved,
}: {
  source: string;
  figureKey: string;
  /** Where it stands in the chat, by which what the reader set in it is found again; undefined elsewhere. */
  place: string | undefined;
  streaming: boolean;
  reserved: number;
}): ReactNode {
  const usedKey = place === undefined ? undefined : `${place} ${figureKey}`;
  const [state, setState] = useState<State>(() => {
    const tree = usedKey === undefined ? undefined : usedCards.tree(usedKey);
    return tree === undefined ? { kind: "starting" } : { kind: "drawn", tree };
  });
  const run = useRef<CardRun | null>(null);
  /** Whether the reader set anything in it: only such a card is kept when it scrolls away. */
  const used = useRef(false);
  const gesture = useRef<{ at: number; used: boolean }>({ at: 0, used: true });
  const effects = use(CardEffectsContext);
  const copy = use(CodeCopyContext);
  const box = useRef<HTMLDivElement>(null);
  const [elapsed] = useState(() => buildElapsed(figureKey, "ui", source, streaming));

  useEffect(() => {
    let alive = true;
    let current: CardRun | null = null;
    let last: UiTree | null = null;
    let failed = false;
    const listen = (reply: UiReply) => {
      if (!alive) return;
      if (reply.kind === "tree") {
        if (!isUiTree(reply.tree)) {
          setState({ kind: "failed", message: "The card gave nothing to draw", last });
          return;
        }
        last = reply.tree;
        failed = false;
        setState({ kind: "drawn", tree: reply.tree });
      } else if (reply.kind === "error") {
        failed = true;
        setState({ kind: "failed", message: String(reply.message), last });
      } else if (reply.kind === "effect" && typeof reply.value === "string") {
        const now = performance.now();
        if (gesture.current.used || now - gesture.current.at > GESTURE_MS) return;
        gesture.current.used = true;
        if (reply.effect === "copy") void copy(reply.value);
        else if (reply.effect === "send") {
          if (effects) effects.send(reply.value);
          else void copy(reply.value);
        } else if (reply.effect === "open" && /^https?:\/\//i.test(reply.value.trim())) {
          window.open(reply.value.trim(), "_blank", "noopener,noreferrer");
        }
      }
    };
    const left = usedKey === undefined ? undefined : usedCards.take(usedKey);
    if (left !== undefined) {
      used.current = true;
      current = left.run;
      run.current = current;
      last = left.tree;
      setState({ kind: "drawn", tree: left.tree });
      current.hear(listen);
    } else {
      compileCard(source).then(
        ({ code, names }) => {
          if (!alive) return;
          current = runCard(code, names, listen);
          run.current = current;
        },
        (error: unknown) =>
          alive && setState({ kind: "failed", message: String(error), last: null }),
      );
    }
    return () => {
      alive = false;
      run.current = null;
      if (current === null) return;
      if (usedKey !== undefined && used.current && last !== null && !failed)
        usedCards.keep(usedKey, { run: current, tree: last });
      else current.stop();
    };
  }, [source, usedKey, copy, effects]);

  const call: Call = (handle, args, clicked) => {
    if (!isUiHandle(handle)) return;
    if (clicked) gesture.current = { at: performance.now(), used: false };
    used.current = true;
    run.current?.call({ handle: handle.$handle, args });
  };

  // The placeholder glides from the room it held to the card's own height, once, when the card first draws.
  const [glide, setGlide] = useState<number | null>(reserved);
  const glided = useRef(false);
  useLayoutEffect(() => {
    if (state.kind === "starting" || glided.current || !box.current) return;
    glided.current = true;
    // At the height it holds now, a shorter card would measure as tall as the room it was given.
    const held = box.current.style.height;
    box.current.style.height = "auto";
    const height = box.current.scrollHeight;
    box.current.style.height = held;
    rememberHeight(figureKey, height);
    if (elapsed === null) {
      setGlide(null);
      return;
    }
    requestAnimationFrame(() => setGlide(height));
    window.setTimeout(() => setGlide(null), 300);
  }, [state.kind, elapsed, figureKey]);

  if (state.kind === "starting") {
    return (
      <div className="vf-placeholder" style={{ height: reserved }} aria-busy="true">
        <span>Building…</span>
      </div>
    );
  }
  const tree = state.kind === "drawn" ? state.tree : state.last;
  const order = { next: 0 };
  return (
    <div
      ref={box}
      className={`vu${elapsed === null ? "" : " vu-live"}`}
      style={
        {
          height: glide ?? undefined,
          "--vu-elapsed": `${Math.round(elapsed ?? 0)}ms`,
        } as CSSProperties
      }
    >
      {tree !== null ? <Node tree={tree} call={call} order={order} /> : null}
      {state.kind === "failed" ? (
        <div className="vf-failed" role="note">
          <span>This interface could not be drawn.</span>
        </div>
      ) : null}
    </div>
  );
}

/** Calls a function of the card's program; `clicked` when the reader clicked for it (`CardEffectsContext`). */
type Call = (handle: UiProp | undefined, args: UiProp[], clicked: boolean) => void;

/** The build-up's order: each element's place, for its delay (frame and title first, then children, row by row). */
type Order = { next: number };

const text = (value: UiProp | undefined): string =>
  value === null || value === undefined ? "" : typeof value === "object" ? "" : String(value);
const number = (value: UiProp | undefined, fallback: number): number => {
  const read = typeof value === "number" ? value : Number(text(value));
  return Number.isFinite(read) ? read : fallback;
};
const list = (value: UiProp | undefined): UiProp[] => (Array.isArray(value) ? value : []);

function Node({ tree, call, order }: { tree: UiTree; call: Call; order: Order }): ReactNode {
  if (typeof tree === "string") return tree;
  const children = tree.children.map((child, index) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: a card's children have no ids; the tree is drawn anew each time
    <Node key={index} tree={child} call={call} order={order} />
  ));
  const step = order.next++;
  const style = { "--i": step } as CSSProperties;
  const p = tree.props;
  if (tree.type === "Fragment") return <>{children}</>;
  if (!isUiComponent(tree.type)) {
    return (
      <span className="vu-unknown" style={style}>
        <span className="vu-unknown-name">{tree.type}</span>
        {children}
      </span>
    );
  }
  switch (tree.type) {
    case "Card":
      return (
        <section className="vu-card vu-in" style={style}>
          {p.title ? <h4 className="vu-card-title">{text(p.title)}</h4> : null}
          {p.subtitle ? <p className="vu-muted">{text(p.subtitle)}</p> : null}
          <div className="vu-stack">{children}</div>
        </section>
      );
    case "Grid":
      return (
        <div
          className="vu-grid"
          style={
            {
              ...style,
              "--vu-columns": Math.min(6, Math.max(1, number(p.columns, 2))),
            } as CSSProperties
          }
        >
          {children}
        </div>
      );
    case "Row":
      return (
        <div className="vu-row" style={style}>
          {children}
        </div>
      );
    case "Box":
      return (
        <div className="vu-stack" style={style}>
          {children}
        </div>
      );
    case "Title":
      return (
        <h4 className="vu-title vu-in" style={style}>
          {children}
        </h4>
      );
    case "Text":
      return (
        <p
          className={`vu-text vu-in${p.muted ? " vu-muted" : ""}`}
          data-size={text(p.size) || undefined}
          data-weight={text(p.weight) || undefined}
          style={style}
        >
          {children}
        </p>
      );
    case "Badge":
      return (
        <span className="vu-badge vu-in" data-tone={text(p.tone) || undefined} style={style}>
          {children}
        </span>
      );
    case "Stat":
      return (
        <div className="vu-stat vu-in" style={style}>
          <span className="vu-muted">{text(p.label)}</span>
          <span className="vu-stat-value">
            {text(p.value)}
            {p.unit ? <span className="vu-stat-unit">{text(p.unit)}</span> : null}
          </span>
          {p.delta !== undefined && p.delta !== null ? (
            <span className="vu-stat-delta" data-down={text(p.delta).startsWith("-") || undefined}>
              {text(p.delta)}
            </span>
          ) : null}
        </div>
      );
    case "Progress": {
      const max = number(p.max, 100);
      const share = Math.min(1, Math.max(0, number(p.value, 0) / (max || 1)));
      return (
        <div className="vu-progress vu-in" style={style}>
          {p.label ? (
            <span className="vu-progress-label">
              <span>{text(p.label)}</span>
              <span className="vu-muted">{Math.round(share * 100)}%</span>
            </span>
          ) : null}
          <span className="vu-progress-track">
            <span className="vu-progress-fill" style={{ width: `${share * 100}%` }} />
          </span>
        </div>
      );
    }
    case "Table": {
      const columns = list(p.columns).map(text);
      return (
        <div className="vu-table vu-in" style={style}>
          <table>
            {columns.length ? (
              <thead>
                <tr>
                  {columns.map((column, index) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: columns are drawn in order
                    <th key={index}>{column}</th>
                  ))}
                </tr>
              </thead>
            ) : null}
            <tbody>
              {list(p.rows).map((row, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: rows are drawn in order
                <tr key={index} className="vu-in" style={{ "--i": order.next++ } as CSSProperties}>
                  {list(row).map((cell, column) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: cells are drawn in order
                    <td key={column}>{text(cell)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    case "List": {
      const items = list(p.items);
      const Tag = p.ordered ? "ol" : "ul";
      return (
        <Tag className="vu-list" style={style}>
          {items.map((item, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: items are drawn in order
            <li key={index} className="vu-in" style={{ "--i": order.next++ } as CSSProperties}>
              {typeof item === "object" && isUiTree(item) ? (
                <Node tree={item} call={call} order={order} />
              ) : (
                text(item)
              )}
            </li>
          ))}
          {children}
        </Tag>
      );
    }
    case "KeyValue":
      return (
        <dl className="vu-kv" style={style}>
          {list(p.items)
            .map((item, at) => ({ item, at }))
            .map(({ item, at }) => {
              const [key, value] = Array.isArray(item)
                ? [text(item[0]), text(item[1])]
                : typeof item === "object" && item !== null
                  ? [
                      text(
                        (item as Record<string, UiProp>).key ??
                          (item as Record<string, UiProp>).label,
                      ),
                      text((item as Record<string, UiProp>).value),
                    ]
                  : [text(item), ""];
              return (
                <div
                  key={at}
                  className="vu-kv-row vu-in"
                  style={{ "--i": order.next++ } as CSSProperties}
                >
                  <dt>{key}</dt>
                  <dd>{value}</dd>
                </div>
              );
            })}
        </dl>
      );
    case "Steps":
    case "Flow": {
      const current = number(p.current, -1);
      return (
        <ol className={tree.type === "Flow" ? "vu-flow" : "vu-steps"} style={style}>
          {list(p.items)
            .map((item, at) => ({ item, index: at }))
            .map(({ item, index }) => {
              const record =
                typeof item === "object" && item !== null && !Array.isArray(item)
                  ? (item as Record<string, UiProp>)
                  : null;
              const title = record ? text(record.title ?? record.label) : text(item);
              const detail = record ? text(record.detail ?? record.description) : "";
              const state =
                current < 0
                  ? undefined
                  : index < current
                    ? "done"
                    : index === current
                      ? "current"
                      : "next";
              return (
                <li
                  key={`${index}`}
                  className="vu-step vu-in"
                  data-state={state}
                  style={{ "--i": order.next++ } as CSSProperties}
                >
                  <span className="vu-step-mark">
                    {state === "done" ? <Check size={12} /> : index + 1}
                  </span>
                  <span className="vu-step-body">
                    <span className="vu-step-title">{title}</span>
                    {detail ? <span className="vu-muted">{detail}</span> : null}
                  </span>
                </li>
              );
            })}
        </ol>
      );
    }
    case "Callout":
      return (
        <aside className="vu-callout vu-in" data-tone={text(p.tone) || undefined} style={style}>
          {p.title ? <strong>{text(p.title)}</strong> : null}
          <div>{children}</div>
        </aside>
      );
    case "Chart": {
      const labels = list(p.labels).map(text);
      const series = list(p.series).flatMap((one) => {
        if (typeof one !== "object" || one === null || Array.isArray(one)) return [];
        const record = one as Record<string, UiProp>;
        return [
          {
            name: text(record.name),
            values: list(record.values).map((v) => (typeof v === "number" ? v : null)),
            unit: text(p.unit) || undefined,
          },
        ];
      });
      if (!labels.length || !series.length) return null;
      const chart: TableChart = { kind: text(p.kind) === "line" ? "line" : "bar", labels, series };
      return (
        <div
          className="vu-chart vu-in"
          style={style}
          // biome-ignore lint/security/noDangerouslySetInnerHtml: drawn by the app's own chart code, every label escaped
          dangerouslySetInnerHTML={{ __html: chartSvg(chart, WEB_CHART_COLORS) }}
        />
      );
    }
    case "Sparkline": {
      const values = list(p.values).filter(
        (v): v is number => typeof v === "number" && Number.isFinite(v),
      );
      if (values.length < 2) return null;
      const low = Math.min(...values);
      const high = Math.max(...values);
      const points = values
        .map(
          (v, i) =>
            `${((i / (values.length - 1)) * 100).toFixed(1)},${(28 - ((v - low) / (high - low || 1)) * 24).toFixed(1)}`,
        )
        .join(" ");
      return (
        <svg
          className="vu-spark vu-in"
          style={style}
          viewBox="0 0 100 30"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <polyline points={points} fill="none" />
        </svg>
      );
    }
    case "Slider": {
      const value = number(p.value, 0);
      return (
        <label className="vu-control vu-in" style={style}>
          <span className="vu-control-label">
            <span>{text(p.label)}</span>
            <span className="vu-muted">
              {value}
              {p.unit ? ` ${text(p.unit)}` : ""}
            </span>
          </span>
          <input
            type="range"
            min={number(p.min, 0)}
            max={number(p.max, 100)}
            step={number(p.step, 1)}
            value={value}
            onChange={(event) => call(p.onChange, [Number(event.currentTarget.value)], false)}
          />
        </label>
      );
    }
    case "Toggle":
      return (
        <label className="vu-toggle vu-in" style={style}>
          <input
            type="checkbox"
            checked={p.value === true}
            onChange={(event) => call(p.onChange, [event.currentTarget.checked], true)}
          />
          <span>{text(p.label)}</span>
        </label>
      );
    case "Select": {
      const options = list(p.options).map(option);
      return (
        <label className="vu-control vu-in" style={style}>
          <span className="vu-control-label">{text(p.label)}</span>
          <select
            value={text(p.value)}
            onChange={(event) => call(p.onChange, [event.currentTarget.value], true)}
          >
            {options.map((one) => (
              <option key={one.value} value={one.value}>
                {one.label}
              </option>
            ))}
          </select>
        </label>
      );
    }
    case "Segmented": {
      const options = list(p.options).map(option);
      return (
        <div className="vu-segmented vu-in" style={style}>
          {options.map((one) => (
            <button
              key={one.value}
              type="button"
              aria-pressed={text(p.value) === one.value}
              onClick={() => call(p.onChange, [one.value], true)}
            >
              {one.label}
            </button>
          ))}
        </div>
      );
    }
    case "Input":
      return (
        <label className="vu-control vu-in" style={style}>
          <span className="vu-control-label">{text(p.label)}</span>
          <input
            type="text"
            defaultValue={text(p.value)}
            placeholder={text(p.placeholder)}
            onChange={(event) => call(p.onChange, [event.currentTarget.value], false)}
          />
        </label>
      );
    case "Button":
      return (
        <button
          type="button"
          className="vu-button vu-in"
          data-tone={text(p.tone) || undefined}
          style={style}
          onClick={() => call(p.onPress, [], true)}
        >
          {text(p.label) || children}
        </button>
      );
    case "Equation": {
      const tex =
        text(p.tex) || tree.children.filter((c): c is string => typeof c === "string").join("");
      if (asksTooMuch(tex)) return <code style={style}>{tex}</code>;
      let html: string;
      try {
        html = katex.renderToString(tex, {
          displayMode: p.display !== false,
          throwOnError: false,
          output: "html",
        });
      } catch {
        return <code style={style}>{tex}</code>;
      }
      return (
        <div
          className="vu-equation vu-in"
          style={style}
          // biome-ignore lint/security/noDangerouslySetInnerHtml: KaTeX's own output for the formula
          dangerouslySetInnerHTML={{ __html: html }}
        />
      );
    }
    case "Code":
      return (
        <pre className="vu-code vu-in" style={style}>
          <code>{text(p.text) || children}</code>
        </pre>
      );
    case "Icon": {
      const Glyph = ICONS[text(p.name).toLowerCase()];
      return Glyph ? <Glyph className="vu-icon" size={16} aria-hidden="true" /> : null;
    }
  }
}

function option(value: UiProp): { label: string; value: string } {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    const record = value as Record<string, UiProp>;
    const v = text(record.value ?? record.label);
    return { label: text(record.label ?? record.value), value: v };
  }
  return { label: text(value), value: text(value) };
}

const ICONS: Record<string, LucideIcon> = {
  check: Check,
  x: X,
  alert: TriangleAlert,
  warning: TriangleAlert,
  error: CircleAlert,
  info: Info,
  "arrow-right": ArrowRight,
  clock: Clock,
  star: Star,
  zap: Zap,
  user: User,
  file: File,
  folder: Folder,
  link: Link,
  cpu: Cpu,
  database: Database,
};
