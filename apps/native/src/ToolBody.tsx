"use dom";

/**
 * An opened tool step, drawn by the web app's own tool views (`ToolView`, the ~35 tools' renderers: diffs, highlighted
 * reads, a command's output, result pictures, a subagent's rows) in a web view of its own: an Expo DOM component, made
 * only while the step is open. The phone's line above it is the step's head, so the card's own head and intent are
 * hidden. Its colours are the theme's (`webLook`), and its height goes back to the phone as it changes, so the chat's
 * list makes room for it.
 */
import type { DOMProps } from "expo/dom";
import { useEffect, useRef } from "react";
import "../../ui/src/styles/syntax.css";
import { ToolView } from "../../ui/src/vendor/collab-web/tool-render/ToolView";
import type { ToolResultLike } from "../../ui/src/vendor/collab-web/tool-render/types";
import "./toolBody.css";

export default function ToolBody({
  name,
  args,
  result,
  running,
  look,
  onHeight,
  agentIds,
  onOpenAgent,
}: {
  name: string;
  args: unknown;
  result?: ToolResultLike;
  running: boolean;
  /** CSS custom properties (`webLook`). */
  look: Readonly<Record<string, string>>;
  /** The view's height in points, each time it changes. */
  onHeight: (height: number) => Promise<void>;
  /** The chat's subagents the phone can show: a step's subagent row links to its view, as the web's to the Agent Hub. */
  agentIds: readonly string[];
  /** Opens a subagent's view (the details panel's Subagents tab). A function can only be a top-level prop here. */
  onOpenAgent: (id: string) => Promise<void>;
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
    <div ref={box} className="tool-body">
      <ToolView
        name={name}
        args={args}
        result={result}
        running={running}
        defaultOpen
        host={{
          hasAgent: (id) => agentIds.includes(id),
          openAgent: (id) => void onOpenAgent(id),
        }}
      />
    </div>
  );
}
