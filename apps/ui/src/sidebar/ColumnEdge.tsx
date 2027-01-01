import { cn } from "cn";
import { type ReactNode, useRef } from "react";
import { LIST_MAX_PX, LIST_MIN_PX, PANEL_MAX_PX, PANEL_MIN_PX, within } from "./size";

/** How far an arrow key moves an edge. */
const STEP_PX = 16;

/** A column at a side of the window, which its inner edge resizes. */
interface Column {
  readonly name: string;
  readonly tour: string;
  /** What the layout reads the column's width from, and the element around the edge that has it, set while it is dragged. */
  readonly variable: "--list-width" | "--panel-width";
  readonly on: string;
  readonly min: number;
  readonly max: number;
  /** 1: it grows to the right, the list; -1: to the left, the side panel. */
  readonly grows: 1 | -1;
}

export const LIST_COLUMN: Column = {
  name: "chat list",
  tour: "chat-list-edge",
  variable: "--list-width",
  on: "[data-app-root]",
  min: LIST_MIN_PX,
  max: LIST_MAX_PX,
  grows: 1,
};

export const PANEL_COLUMN: Column = {
  name: "side panel",
  tour: "side-panel-edge",
  variable: "--panel-width",
  on: "aside",
  min: PANEL_MIN_PX,
  max: PANEL_MAX_PX,
  grows: -1,
};

/**
 * The inner edge of a column, which resizes it (#2805), as a window splitter: a drag moves it, the arrow keys move it
 * when it has the keyboard, and a double click puts the layout's own width back. It sits over the edge, inside the
 * column's box (which is `relative`). While it is dragged it moves the column itself, a frame at a time, and gives the
 * new width once, when it is let go: given on every move, the whole app drew again each time and the drag lagged (#2826).
 * On a tablet a finger takes it from 28 px of the chat beside it too (#2779).
 */
export function ColumnEdge({
  column,
  width,
  onResize,
}: {
  readonly column: Column;
  /** The width the column was given; null while it has the layout's own. */
  readonly width: number | null;
  readonly onResize: (px: number | null) => void;
}): ReactNode {
  const { name, tour, variable, on, min, max, grows } = column;
  const drag = useRef<{
    readonly x: number;
    readonly width: number;
    /** The element whose variable sets the column. */
    readonly root: HTMLElement | null;
    latest: number;
    moved: boolean;
    frame: number;
  } | null>(null);
  /** The column's width on screen: the given one may be more than the window has room for. */
  const shown = (edge: HTMLElement): number =>
    edge.parentElement?.getBoundingClientRect().width ?? width ?? min;
  /** The drag is over: the width it reached is given once. */
  const end = (): void => {
    const done = drag.current;
    drag.current = null;
    if (done === null) return;
    cancelAnimationFrame(done.frame);
    if (done.moved && done.latest !== done.width) onResize(done.latest);
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: a focusable window splitter is a `separator` with a value; no element is one
    <div
      data-tour={tour}
      role="separator"
      aria-orientation="vertical"
      aria-label={`Resize the ${name}`}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={width ?? undefined}
      tabIndex={0}
      title={`Drag to resize the ${name}. Double-click to reset its width.`}
      className={cn(
        "absolute inset-y-0 z-10 w-2 cursor-col-resize touch-none outline-none hover:bg-l2 focus-visible:bg-l3",
        "tablet:before:absolute tablet:before:inset-y-0",
        grows === 1
          ? "-right-1 tablet:before:left-0 tablet:before:-right-6"
          : "-left-1 tablet:before:right-0 tablet:before:-left-6",
      )}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        const start = shown(event.currentTarget);
        drag.current = {
          x: event.clientX,
          width: start,
          root: event.currentTarget.closest<HTMLElement>(on),
          latest: start,
          moved: false,
          frame: 0,
        };
      }}
      onPointerMove={(event) => {
        const current = drag.current;
        if (current === null) return;
        if (!current.moved) {
          current.moved = true;
          // The layout's own width becomes a given one, so the column reads its variable.
          if (width === null) onResize(current.width);
        }
        current.latest = within(current.width + grows * (event.clientX - current.x), min, max);
        if (current.frame !== 0) return;
        current.frame = requestAnimationFrame(() => {
          current.frame = 0;
          current.root?.style.setProperty(variable, `${current.latest}px`);
        });
      }}
      onPointerUp={end}
      onLostPointerCapture={end}
      onDoubleClick={() => onResize(null)}
      onKeyDown={(event) => {
        const step =
          event.key === "ArrowLeft" ? -STEP_PX : event.key === "ArrowRight" ? STEP_PX : 0;
        if (step === 0) return;
        event.preventDefault();
        onResize(shown(event.currentTarget) + grows * step);
      }}
    />
  );
}
