import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";
import { markLate, ReadLine } from "./readLine";
import { scrollParentOf } from "./scrollParent";
import { ScrollUnderWay } from "./scrollUnderWay";

/**
 * Keeps the line that is read where it is while what stands over it changes its height: a diagram that is drawn, a card
 * that answers, a picture that comes, a formula whose letters come late. Every list of texts has it but the chat's own
 * (`tl-scroll`), which places its rows itself and holds the same line (`chat/TranscriptList.tsx`).
 *
 * Measured, not left to the browser (`overflow-anchor`): WebKitGTK, the desktop window's engine, holds nothing in place,
 * and WebKit elsewhere holds it a frame late, so that the text jumped there and back. The page tells of a changed height
 * after it is laid out and before it is shown, and the list is put right in between; while nothing changes, nothing is
 * measured.
 */
class StillText {
  readonly #list: HTMLElement;
  readonly #late = new Set<Element>();
  readonly #heights: ResizeObserver;
  readonly #parts: MutationObserver;
  readonly #scroll: ScrollUnderWay;
  readonly #stop = new AbortController();
  #line: ReadLine | null = null;
  /** The list's position as of the last look at it, and what of it the browser rounded off. */
  #top = 0;
  #rest = 0;
  #atEnd = false;
  /** How high the text was then, and whether the line is to be found anew once the page has told of what changed. */
  #high = 0;
  #later = false;
  /** What the list could not be moved by yet, as the reader's scroll goes on: its text is drawn that much higher. */
  #held = 0;
  #users = 0;

  constructor(list: HTMLElement) {
    this.#list = list;
    list.style.setProperty("overflow-anchor", "none");
    this.#heights = new ResizeObserver((entries) =>
      this.#changed(entries.some(({ target }) => this.#late.has(target))),
    );
    this.#parts = new MutationObserver((changes) => {
      for (const { addedNodes, removedNodes } of changes) {
        for (const part of removedNodes)
          if (part instanceof HTMLElement) {
            part.style.translate = "";
            this.#heights.unobserve(part);
          }
        for (const part of addedNodes) if (part instanceof Element) this.#heights.observe(part);
      }
      if (this.#held !== 0) this.#shift();
    });
    for (const part of list.children) this.#heights.observe(part);
    this.#parts.observe(list, { childList: true });
    this.#scroll = new ScrollUnderWay(
      list,
      (on) => {
        if (on) return;
        this.#settle();
        if (list.scrollHeight === this.#high) this.#look();
      },
      true,
    );
    const quietly = { passive: true, signal: this.#stop.signal } as const;
    // A position written here is no scroll of the reader's: the line stays the one it was.
    list.addEventListener(
      "scroll",
      () => {
        if (list.scrollTop === this.#top) return;
        // The text changed as well, and is yet to tell of it: the line that was read tells by how much.
        if (!this.#later && list.scrollHeight !== this.#high) this.#later = true;
        else this.#look(this.#scroll.on);
      },
      quietly,
    );
    // What is pressed stays under the hand: what it opens goes under it, at the list's end too.
    list.addEventListener(
      "pointerdown",
      () => {
        this.#look();
        this.#atEnd = false;
      },
      { ...quietly, capture: true },
    );
    this.#look();
  }

  use(): () => void {
    this.#users += 1;
    return () => {
      this.#users -= 1;
      if (this.#users > 0) return;
      lists.delete(this.#list);
      this.#settle();
      this.#heights.disconnect();
      this.#parts.disconnect();
      this.#scroll.stop();
      this.#stop.abort();
      this.#list.style.removeProperty("overflow-anchor");
    };
  }

  /** A part that gets its height late: at the list's end, it leaves the end in view. */
  late(part: HTMLElement): () => void {
    markLate(part);
    this.#late.add(part);
    this.#heights.observe(part);
    return () => {
      this.#late.delete(part);
      this.#heights.unobserve(part);
    };
  }

  /** The app put the list somewhere itself: what stands there is read from now on. */
  put(): void {
    this.#look(this.#scroll.on);
  }

  /** From where the line's place counts: the text's own beginning, wherever the list stands in it. */
  #from(): number {
    return this.#list.getBoundingClientRect().top - this.#list.scrollTop - this.#held;
  }

  /** Finds the line that is read; `passing`: as the reader scrolls on. */
  #look(passing = false): void {
    const list = this.#list;
    this.#later = false;
    this.#line = ReadLine.in(
      list,
      list.getBoundingClientRect().top + list.clientTop,
      this.#from(),
      passing,
    );
    this.#rest = 0;
    this.#note();
  }

  #note(): void {
    const list = this.#list;
    this.#top = list.scrollTop;
    this.#high = list.scrollHeight;
    this.#atEnd = this.#top > 0 && this.#high - this.#top - list.clientHeight < 1;
  }

  #changed(late: boolean): void {
    const list = this.#list;
    // Hidden, it has no heights.
    if (list.clientHeight === 0) return;
    const moved = this.#line?.moved(this.#from()) ?? null;
    const top = list.scrollTop;
    if (this.#scroll.on) {
      if (moved !== null && moved !== 0) {
        // A text that got shorter near its end took the list up with it: that much is done.
        const taken = this.#later ? 0 : Math.min(0, top - this.#top);
        this.#held += moved - taken;
        // What grew and shrank again leaves no crumbs.
        if (Math.abs(this.#held) < 0.01) this.#held = 0;
        this.#shift();
      }
    } else if (late && this.#atEnd) {
      list.scrollTop = list.scrollHeight;
    } else if (top > this.#top) {
      // Whoever moved the list down since knows the new heights. (Up, a text moved it that was shorter for a moment.)
      this.#look();
      return;
    } else if (moved !== null && Math.abs(moved + this.#rest) >= 0.5) {
      const wanted = this.#top + this.#rest + moved;
      list.scrollTop = wanted;
      const rest = wanted - list.scrollTop;
      this.#rest = Math.abs(rest) < 1 ? rest : 0;
    } else if (moved !== null) this.#rest += moved;
    if (moved === null || this.#later) this.#look(this.#scroll.on);
    else this.#note();
  }

  /** Draws the text higher by what is held: no position is written, which would end the reader's scroll. */
  #shift(): void {
    for (const part of this.#list.children)
      if (part instanceof HTMLElement)
        part.style.translate = this.#held === 0 ? "" : `0 ${-this.#held}px`;
  }

  /** The reader's scroll has ended: the list is moved by what was held, and its text drawn in its place again. */
  #settle(): void {
    if (this.#held === 0) return;
    const wanted = this.#list.scrollTop + this.#held;
    this.#held = 0;
    this.#shift();
    this.#list.scrollTop = wanted;
    this.#note();
  }
}

const lists = new WeakMap<HTMLElement, StillText>();

function stillTextOf(list: HTMLElement): StillText {
  let still = lists.get(list);
  if (still === undefined) {
    still = new StillText(list);
    lists.set(list, still);
  }
  return still;
}

/**
 * For a list the app itself puts somewhere (its end, an entry), right after it did. The page tells of that place with the
 * next picture only: when the text had changed its height by then as well, the list went back to where it was before.
 */
export const readFromHere = (list: HTMLElement): void => lists.get(list)?.put();

/** Keeps the line that is read in `list` where it is, whatever in it changes its height. */
export function useStillText(list: RefObject<HTMLElement | null>): void {
  const kept = useRef<{ readonly list: HTMLElement | null; readonly stop: () => void }>(null);
  // The list may show later than what it is a part of.
  useLayoutEffect(() => {
    if (kept.current?.list === list.current) return;
    kept.current?.stop();
    kept.current =
      list.current === null ? null : { list: list.current, stop: stillTextOf(list.current).use() };
  });
  useEffect(
    () => () => {
      kept.current?.stop();
      kept.current = null;
    },
    [],
  );
}

/** A part of a text that gets its height later than the text: what is read stays where it is as it does. */
export function useLatePart(part: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const element = part.current;
    if (element === null) return;
    const list = scrollParentOf(element);
    if (list === null || list.classList.contains("tl-scroll")) {
      markLate(element);
      return;
    }
    const still = stillTextOf(list);
    const leave = still.use();
    const forget = still.late(element);
    return () => {
      forget();
      leave();
    };
  }, [part]);
}
