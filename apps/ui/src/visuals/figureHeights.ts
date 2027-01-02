/**
 * How high each figure was drawn last time, by its source, the width it had and the theme: drawn again, after a reload
 * or in a chat gone back to, it has its own room from the start, and the text under it stays where it is. An estimate is
 * some lines off.
 */

const KEY = "omp-app:figure-heights";
/** The figures a height is kept of; the one seen longest ago goes first. */
const KEPT = 300;
/** How long a figure nobody saw is remembered. */
const DAYS = 30;
const DAY_MS = 86_400_000;
/** Widths this near are the same one: a scrollbar comes and goes. */
const SAME_PX = 8;

interface Drawn {
  readonly width: number;
  readonly theme: string;
  readonly height: number;
  /** The day it was seen last. */
  readonly day: number;
}

const isDrawn = (value: unknown): value is Drawn => {
  const { width, theme, height, day } = (value ?? {}) as Partial<Record<keyof Drawn, unknown>>;
  return (
    typeof width === "number" &&
    typeof theme === "string" &&
    typeof height === "number" &&
    height > 0 &&
    typeof day === "number"
  );
};

export class FigureHeights {
  readonly #storage: () => Pick<Storage, "getItem" | "setItem">;
  readonly #today: () => number;
  /** By figure; the one seen last at the end. */
  readonly #figures: Map<string, readonly Drawn[]>;
  #changed = false;

  constructor(
    storage: () => Pick<Storage, "getItem" | "setItem">,
    today = () => Math.floor(Date.now() / DAY_MS),
  ) {
    this.#storage = storage;
    this.#today = today;
    this.#figures = this.#read();
  }

  /** A figure's height at this width and in this theme; else as it was drawn last at all, the nearest to it there is. */
  get(figure: string, width: number, theme: string): number | undefined {
    const drawn = this.#figures.get(figure);
    const same = drawn?.find(
      (each) => each.theme === theme && Math.abs(each.width - width) <= SAME_PX,
    );
    return (same ?? drawn?.at(-1))?.height;
  }

  set(figure: string, width: number, theme: string, height: number): void {
    if (height <= 0 || width <= 0) return;
    const now = { width, theme, height: Math.round(height), day: this.#today() };
    const others = (this.#figures.get(figure) ?? []).filter(
      (each) => each.theme !== theme || Math.abs(each.width - width) > SAME_PX,
    );
    this.#figures.delete(figure);
    // A window dragged wider has many widths: the last few.
    this.#figures.set(figure, [...others.slice(-3), now]);
    this.#changed = true;
  }

  /** Writes them down for the page's next load, with those another window wrote meanwhile. */
  keep(): void {
    if (!this.#changed) return;
    this.#changed = false;
    const all = this.#read();
    for (const [figure, drawn] of this.#figures) {
      all.delete(figure);
      all.set(figure, drawn);
    }
    try {
      this.#storage().setItem(KEY, JSON.stringify([...all].slice(-KEPT)));
    } catch {
      // No storage, or a full one: known until the page goes.
    }
  }

  #read(): Map<string, readonly Drawn[]> {
    try {
      const kept: unknown = JSON.parse(this.#storage().getItem(KEY) ?? "[]");
      const oldest = this.#today() - DAYS;
      return new Map(
        (Array.isArray(kept) ? kept : []).flatMap((each): [string, readonly Drawn[]][] => {
          if (!Array.isArray(each) || typeof each[0] !== "string" || !Array.isArray(each[1]))
            return [];
          const drawn = each[1].filter(isDrawn).filter(({ day }) => day >= oldest);
          return drawn.length === 0 ? [] : [[each[0], drawn]];
        }),
      );
    } catch {
      return new Map();
    }
  }
}

export const figureHeights = new FigureHeights(() => localStorage);
// The phone's figures have a page each, which iOS ends without a word; the app keeps their heights itself.
globalThis.addEventListener?.("pagehide", () => figureHeights.keep());
globalThis.document?.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") figureHeights.keep();
});

/** The theme as far as it can change a figure's height: its colours, and the style's letters. */
export function themeNow(): string {
  const { theme = "", style = "" } = globalThis.document?.documentElement.dataset ?? {};
  return `${theme} ${style}`;
}
