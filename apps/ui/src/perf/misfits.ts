/**
 * What does not fit on the screen: words cut at an edge, a short label broken in two, words squeezed into a narrow column,
 * a control over another, something past the window's side, a choice that shows nothing. Each was found by the person who
 * uses the app, on their own screen, with their own long names and big numbers; this looks for them instead, on every
 * screen that stands still, and the browser tests run with it (`real-omp.ts`), so each of them checks its screens too.
 *
 * It tells what is wrong, where by the app's own names, and by how much (`DeviceEvent`, `misfit`), never what is written
 * there; the same thing at the same place once a day.
 */
import type { AppClient } from "@omp-app/client";
import { Finds, nameOf } from "./misfitsTold";

export type MisfitKind = "cut" | "broken" | "squeezed" | "covered" | "off" | "empty";

export interface Misfit {
  readonly kind: MisfitKind;
  readonly element: Element;
  /** Where, by the app's own names, the outermost first: `dialog-content › button`. */
  readonly place: string;
  /** How much of it is missing, or lies over another. */
  readonly px: number;
}

/** An ellipsis that leaves fewer characters than this of a longer text leaves nothing to tell it by. */
const LEAST_SHOWN = 8;
/** A label this short belongs on one line. */
const LABEL_CHARS = 12;
/** More lines than this in a column narrower than this are words squeezed into it. */
const COLUMN_LINES = 4;
const COLUMN_PX = 130;
/** What two controls may share, and what may be past an edge: a border, a rounding, a focus ring. */
const SHARED_PX = 3;
const EDGE_PX = 2;

const CONTROL =
  'button,a[href],input,select,textarea,summary,[role="button"],[role="switch"],[role="tab"],[role="checkbox"],[role="radio"],[role="combobox"],[role="menuitem"],[role="option"],[role="slider"]';
/** Its words leave room for the buttons in it. */
const FIELD = "input,textarea";
/** What opens over the page, and covers it on purpose. */
const SURFACE =
  '[role="menu"],[role="dialog"],[role="alertdialog"],[role="listbox"],[role="tooltip"],[data-slot="popover-content"],[data-sonner-toaster],.ag-drawer';
/** Its lines are as long as they are, and scroll sideways; or it is drawn by something else. */
const NOT_LAID_OUT =
  'svg,canvas,iframe,video,pre,code,.katex,.xterm,.cm-editor,textarea,select,[contenteditable="true"]';
/** Words that show something without text. */
const PICTURE = "svg,img,canvas,video";
/** Written without spaces: broken anywhere. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;
/** A word anyone expects whole on its line. */
const PLAIN_WORD = /\p{L}{4,14}/gu;

/** One side of what is left to see of something, and whether what is past it can be scrolled to. */
interface Side {
  readonly at: number;
  readonly open: boolean;
  /** It is the window's own. */
  readonly window: boolean;
}
interface Frame {
  readonly left: Side;
  readonly right: Side;
  readonly top: Side;
  readonly bottom: Side;
}
/** What a part of the page hands on to what is in it. */
interface Around {
  /** What is in it can be seen within this. */
  readonly frame: Frame;
  /** The nearest part that floats over the page, and the nearest that scrolls. */
  readonly floats: Element | null;
  readonly scrolls: Element | null;
}
interface Control {
  readonly element: Element;
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
  readonly floats: Element | null;
  readonly scrolls: Element | null;
}

/** The nearest named parts around `element`, and what it is itself. */
export function placeOf(element: Element): string {
  const named = (part: Element): string | null =>
    part.getAttribute("data-slot") ??
    part.getAttribute("data-testid") ??
    part.getAttribute("data-tour") ??
    part.getAttribute("role");
  const own =
    named(element) ??
    [element.tagName.toLowerCase(), ...[...element.classList].slice(0, 2)].join(".");
  const names = [own];
  for (let up = element.parentElement; up !== null && names.length < 4; up = up.parentElement) {
    const name = named(up);
    if (name !== null && name !== names[0]) names.unshift(name);
  }
  return names.join(" › ").slice(-100);
}

/** A side of what is in a part whose own edge is `at`: what is past it comes into view if the part scrolls. */
const inner = (one: Side, at: number, rolls: boolean, most: boolean): Side => {
  const tighter = most ? at < one.at : at > one.at;
  if (rolls) return { at: tighter ? at : one.at, open: true, window: false };
  return tighter ? { at, open: false, window: false } : one;
};

/** How many lines `rects` are on: a rectangle that begins below the ones before it begins a line. */
function linesOf(rects: readonly DOMRect[]): number {
  let lines = 0;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const rect of [...rects].sort((a, b) => a.top - b.top)) {
    if (rect.width < 1 || rect.top < bottom - 2) continue;
    lines += 1;
    bottom = rect.bottom;
  }
  return lines;
}

/** The nearest part around `element` (or itself) that lays its words out as a block. */
function blockOf(element: Element): Element {
  let block = element;
  while (block.parentElement !== null && getComputedStyle(block).display.startsWith("inline")) {
    // A part of its own within a line (`inline-flex`) lays its words out itself.
    if (getComputedStyle(block).display !== "inline") break;
    block = block.parentElement;
  }
  return block;
}

/** The texts `block` lays out itself and shows: not those for screen readers alone, nor those of a block within it. */
function textsOf(block: Element): Text[] {
  const texts: Text[] = [];
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (parent === null || !/\S/.test(node.nodeValue ?? "")) continue;
    if (parent !== block) {
      if (parent.closest(`${NOT_LAID_OUT},[aria-hidden="true"]`) !== null) continue;
      const { visibility, opacity } = getComputedStyle(parent);
      if (visibility === "hidden" || opacity === "0" || parent.clientWidth === 1) continue;
      if (blockOf(parent) !== block) continue;
    }
    texts.push(node as Text);
  }
  return texts;
}

/** The rectangles of the lines `texts` are on. */
function linesIn(texts: readonly Text[]): DOMRect[] {
  const range = document.createRange();
  return texts
    .flatMap((text) => {
      range.selectNodeContents(text);
      return [...range.getClientRects()];
    })
    .filter((rect) => rect.width >= 1 && rect.height >= 1);
}

/** What is wrong with the words of `block`, seen within `frame`. */
function wordsMisfit(block: Element, style: CSSStyleDeclaration, frame: Frame): Misfit | null {
  const say = (kind: MisfitKind, px: number): Misfit => ({
    kind,
    element: block,
    place: placeOf(block),
    px: Math.round(px),
  });
  const texts = textsOf(block);
  const text = texts
    .map((one) => one.nodeValue ?? "")
    .join("")
    .trim();
  const box = block.getBoundingClientRect();
  const rects = linesIn(texts);
  if (rects.length === 0) return null;

  if (style.textOverflow === "ellipsis" && style.overflowX !== "visible") {
    const more = block.scrollWidth - block.clientWidth;
    if (more > 1) {
      const shown = Math.floor((text.length * block.clientWidth) / block.scrollWidth) - 1;
      return shown < LEAST_SHOWN ? say("cut", more) : null;
    }
  } else if (style.webkitLineClamp === "none" || style.webkitLineClamp === "") {
    const own = style.overflowX !== "visible" || style.overflowY !== "visible";
    const right = own
      ? inner(
          frame.right,
          box.right,
          style.overflowX === "auto" || style.overflowX === "scroll",
          true,
        )
      : frame.right;
    const bottom = own
      ? inner(
          frame.bottom,
          box.bottom,
          style.overflowY === "auto" || style.overflowY === "scroll",
          true,
        )
      : frame.bottom;
    for (const rect of rects) {
      if (!right.open && rect.right > right.at + EDGE_PX && rect.top < bottom.at)
        return say(right.window ? "off" : "cut", rect.right - right.at);
      if (!frame.left.open && rect.left < frame.left.at - EDGE_PX && rect.top < bottom.at)
        return say(frame.left.window ? "off" : "cut", frame.left.at - rect.left);
      // A line cut through its middle; one wholly below the edge is a preview's, with its own way to the rest.
      if (!bottom.open && rect.top < bottom.at - SHARED_PX && rect.bottom > bottom.at + SHARED_PX)
        return say(bottom.window ? "off" : "cut", rect.bottom - bottom.at);
    }
  }

  const spaced = !UNSPACED.test(text) && !style.whiteSpace.startsWith("pre");
  const lines = linesOf(rects);
  if (lines < 2) return null;
  if (spaced && text.length <= LABEL_CHARS && block.querySelector("br") === null)
    return say("broken", box.height - (rects[0]?.height ?? 0));
  if (lines > COLUMN_LINES && box.width < COLUMN_PX) return say("squeezed", COLUMN_PX - box.width);
  if (spaced && box.width < 2 * COLUMN_PX && style.hyphens !== "auto") {
    const broken = brokenWord(texts);
    if (broken !== null) return say("broken", broken);
  }
  return null;
}

/** A plain word of `texts` that goes on in the next line: how much of it does. Null when each is whole. */
function brokenWord(texts: readonly Text[]): number | null {
  let left = 60;
  for (const node of texts) {
    const text = node.nodeValue ?? "";
    for (const word of text.matchAll(PLAIN_WORD)) {
      left -= 1;
      if (left < 0) return null;
      const before = text[word.index - 1];
      const after = text[word.index + word[0].length];
      // Part of an address, a file's name, a longer word.
      if (/[^\s"“”'‘’(]/u.test(before ?? " ") || /[^\s"“”'‘’).,:;!?…]/u.test(after ?? " "))
        continue;
      const range = document.createRange();
      range.setStart(node, word.index);
      range.setEnd(node, word.index + word[0].length);
      const parts = [...range.getClientRects()].filter((rect) => rect.width >= 1);
      if (linesOf(parts) > 1) return Math.max(1, Math.round(parts.at(-1)?.width ?? 1));
    }
  }
  return null;
}

/** Whether `element`, which shows something of itself, shows nothing. */
function showsNothing(element: Element): boolean {
  if (element instanceof HTMLSelectElement)
    return (element.selectedOptions[0]?.text ?? "").trim() === "" && element.options.length > 0;
  const words = (element.textContent ?? "").trim();
  if (element.matches('[data-slot="select-trigger"]')) return words === "";
  if (!element.matches('button,a[href],[role="button"],[role="combobox"]:not(input)')) return false;
  return (
    words === "" &&
    element.querySelector(PICTURE) === null &&
    !element.hasAttribute("aria-label") &&
    !element.hasAttribute("aria-labelledby") &&
    !element.hasAttribute("title") &&
    getComputedStyle(element).backgroundImage === "none"
  );
}

/** Whether one of two controls lies over the other by mistake: how far. Null when they are apart, or it is meant. */
function overlap(one: Control, other: Control): number | null {
  const across = Math.min(one.right, other.right) - Math.max(one.left, other.left);
  const down = Math.min(one.bottom, other.bottom) - Math.max(one.top, other.top);
  if (across <= SHARED_PX || down <= SHARED_PX) return null;
  if (one.element.contains(other.element) || other.element.contains(one.element)) return null;
  // One floats over the page, or over what scrolls under it.
  if (one.floats !== other.floats || one.scrolls !== other.scrolls) return null;
  if (one.element.closest(SURFACE) !== other.element.closest(SURFACE)) return null;
  if (within(one, other)) return other.element.matches(FIELD) ? null : overWords(one, other);
  if (within(other, one)) return one.element.matches(FIELD) ? null : overWords(other, one);
  return roundAndApart(one, other) || apartInLines(one.element, other.element)
    ? null
    : Math.min(across, down);
}

/** Whether a link that goes on in the next line only has the other beside it: its box is round both lines, its words are not. */
function apartInLines(one: Element, other: Element): boolean {
  const parts = [...one.getClientRects()];
  const others = [...other.getClientRects()];
  if (parts.length < 2 && others.length < 2) return false;
  return !parts.some((part) =>
    others.some(
      (each) =>
        Math.min(part.right, each.right) - Math.max(part.left, each.left) > SHARED_PX &&
        Math.min(part.bottom, each.bottom) - Math.max(part.top, each.top) > SHARED_PX,
    ),
  );
}

/** Whether both are round and do no more than touch, as the hours on a clock's face: their boxes share corners that neither fills. */
function roundAndApart(one: Control, other: Control): boolean {
  if (!isRound(one) || !isRound(other)) return false;
  const across = (one.left + one.right - other.left - other.right) / 2;
  const down = (one.top + one.bottom - other.top - other.bottom) / 2;
  const radii = (one.right - one.left + other.right - other.left) / 2;
  return Math.hypot(across, down) > radii - SHARED_PX;
}

function isRound({ element, left, right, top, bottom }: Control): boolean {
  const size = right - left;
  if (Math.abs(size - (bottom - top)) >= 1) return false;
  const radius = getComputedStyle(element).borderTopLeftRadius;
  return Number.parseFloat(radius) >= (radius.endsWith("%") ? 50 : size / 2 - 1);
}

/** Whether `small` lies within `large`: a button in a field (clear, show, send), a row with buttons of its own. */
const within = (small: Control, large: Control): boolean =>
  small.left >= large.left - 1 &&
  small.right <= large.right + 1 &&
  small.top >= large.top - 1 &&
  small.bottom <= large.bottom + 1;

/** How far `small` lies over the words of the row `large` it is in; null when they leave it room. */
function overWords(small: Control, large: Control): number | null {
  // Buttons that come over the end of a row's name while the pointer or the keys are on it, and go with them.
  if (large.element.parentElement?.matches(":hover,:focus-within") === true) return null;
  const range = document.createRange();
  const walker = document.createTreeWalker(large.element, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const box = node.parentElement?.getBoundingClientRect();
    if (box === undefined || !/\S/.test(node.nodeValue ?? "")) continue;
    range.selectNodeContents(node);
    for (const line of range.getClientRects()) {
      // What an ellipsis took is behind its box's end.
      const across = Math.min(small.right, line.right, box.right) - Math.max(small.left, line.left);
      const down = Math.min(small.bottom, line.bottom) - Math.max(small.top, line.top);
      if (across > SHARED_PX && down > SHARED_PX) return Math.min(across, down);
    }
  }
  return null;
}

/**
 * What does not fit in `root`, one part of the page a step: `next()` goes on, so a caller can stop between two and leave
 * the page to its person.
 */
export function* misfits(root: Element = document.body): Generator<undefined, Misfit[]> {
  const found: Misfit[] = [];
  const side = (at: number, open: boolean): Side => ({ at, open, window: true });
  const page = document.scrollingElement ?? document.documentElement;
  const rolls =
    page.scrollHeight > window.innerHeight + 1 && getComputedStyle(page).overflowY !== "hidden";
  const view: Around = {
    frame: {
      left: side(0, false),
      right: side(window.innerWidth, false),
      top: side(0, rolls),
      bottom: side(window.innerHeight, rolls),
    },
    floats: null,
    scrolls: null,
  };
  const wide = page.scrollWidth - window.innerWidth;
  if (wide > 1) found.push({ kind: "off", element: page, place: "the page", px: Math.round(wide) });

  const around = new Map<Element, Around>();
  /** What `element` stands in, and what it hands on to what is in it. */
  const enter = (element: Element, style: CSSStyleDeclaration, rect: DOMRect) => {
    const fixed = style.position === "fixed";
    const holder =
      style.position === "absolute" ? (element as HTMLElement).offsetParent : element.parentElement;
    const given = fixed ? view : ((holder === null ? undefined : around.get(holder)) ?? view);
    const { frame } = given;
    const rollsX = style.overflowX === "auto" || style.overflowX === "scroll";
    const rollsY = style.overflowY === "auto" || style.overflowY === "scroll";
    around.set(element, {
      frame:
        style.overflowX === "visible" && style.overflowY === "visible"
          ? frame
          : {
              left: inner(frame.left, rect.left, rollsX, false),
              right: inner(frame.right, rect.right, rollsX, true),
              top: inner(frame.top, rect.top, rollsY, false),
              bottom: inner(frame.bottom, rect.bottom, rollsY, true),
            },
      floats: fixed || style.position === "sticky" ? element : given.floats,
      scrolls: rollsX || rollsY ? element : given.scrolls,
    });
    return given;
  };
  // Of a part looked at alone, what it stands in clips and scrolls it all the same.
  const holders: Element[] = [];
  if (root !== document.body)
    for (let up = root.parentElement; up !== null && up !== page; up = up.parentElement)
      holders.unshift(up);
  for (const each of holders) enter(each, getComputedStyle(each), each.getBoundingClientRect());

  const looked = new Set<Element>();
  const controls: Control[] = [];
  const stack: Element[] = [root];
  for (let element = stack.pop(); element !== undefined; element = stack.pop()) {
    yield;
    const style = getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0")
      continue;
    if (element.hasAttribute("inert") || element.getAttribute("aria-hidden") === "true") continue;
    // What a closed fold holds has its place in the page all the same.
    const fold = element.parentElement;
    if (fold instanceof HTMLDetailsElement && !fold.open && element.tagName !== "SUMMARY") continue;
    const rect = element.getBoundingClientRect();
    const sized = rect.width >= 2 && rect.height >= 2;
    const clips = style.overflowX !== "visible" || style.overflowY !== "visible";
    // Kept for screen readers alone.
    if (!sized && clips) continue;

    const given = enter(element, style, rect);
    const { frame } = given;
    // Wholly above or below what there is to see: what scrolls there shows it, and a fold has its own way to the rest.
    // Past the window's own end nothing leads to it.
    if (
      sized &&
      (rect.bottom <= frame.top.at || rect.top >= frame.bottom.at) &&
      (rect.top < frame.bottom.at
        ? frame.top.open || !frame.top.window
        : frame.bottom.open || !frame.bottom.window)
    )
      continue;
    if (sized && element.matches(CONTROL)) {
      const past = Math.max(rect.right - frame.right.at, frame.left.at - rect.left);
      const beyond =
        rect.right - frame.right.at >= frame.left.at - rect.left ? frame.right : frame.left;
      const below = rect.bottom - frame.bottom.at;
      if (showsNothing(element))
        found.push({ kind: "empty", element, place: placeOf(element), px: Math.round(rect.width) });
      else if (past > SHARED_PX && !beyond.open)
        found.push({
          kind: beyond.window ? "off" : "cut",
          element,
          place: placeOf(element),
          px: Math.round(past),
        });
      else if (below > SHARED_PX && !frame.bottom.open)
        found.push({
          kind: frame.bottom.window ? "off" : "cut",
          element,
          place: placeOf(element),
          px: Math.round(below),
        });
      else
        controls.push({
          element,
          left: Math.max(rect.left, frame.left.at),
          right: Math.min(rect.right, frame.right.at),
          top: Math.max(rect.top, frame.top.at),
          bottom: Math.min(rect.bottom, frame.bottom.at),
          floats: around.get(element)?.floats ?? null,
          scrolls: given.scrolls,
        });
    }
    if (element.matches(NOT_LAID_OUT)) continue;

    if (
      [...element.childNodes].some(
        (node) => node.nodeType === Node.TEXT_NODE && /\S/.test(node.nodeValue ?? ""),
      )
    ) {
      const block = blockOf(element);
      if (!looked.has(block)) {
        looked.add(block);
        const at = around.get(block);
        const wrong =
          at === undefined
            ? null
            : wordsMisfit(
                block,
                block === element ? style : getComputedStyle(block),
                block === element ? frame : at.frame,
              );
        if (wrong !== null) found.push(wrong);
      }
    }
    for (const child of element.children) stack.push(child);
  }

  for (const [at, one] of controls.entries()) {
    yield;
    for (let next = at + 1; next < controls.length; next += 1) {
      const other = controls[next];
      const px = other === undefined ? null : overlap(one, other);
      if (px !== null)
        found.push({
          kind: "covered",
          element: one.element,
          place: `${placeOf(one.element)} and ${placeOf(other?.element ?? one.element)
            .split(" › ")
            .at(-1)}`,
          px: Math.round(px),
        });
    }
  }
  return found;
}

/** The page is looked at once it was left alone this long, and a find once more as long after: it still stands so. */
const STILL_MS = 1_000;
const EVERY_MS = 5_000;
/** The longest one piece of a look holds the page. */
const SLICE_MS = 4;
const TOLD_KEY = "omp-app:misfits";

/** A find as a browser test reads it: with its words, and the window's width. */
interface TrialFind {
  readonly kind: MisfitKind;
  readonly place: string;
  readonly px: number;
  readonly width: number;
  readonly words: string;
}
/** What a browser test sets before the page loads: shorter waits, and everything found. */
interface Trial {
  readonly everyMs?: number;
  readonly stillMs?: number;
  readonly found?: (misfit: TrialFind) => void;
  /** Set here: what does not fit in a part of the page (all of it without one) right now. */
  now?: (root?: Element) => readonly TrialFind[];
  readonly looked?: (look: { parts: number; pieces: number; ms: number }) => void;
}

/** Where this browser keeps the places told today; without storage they are told again with the next page. */
const told = {
  read: (): string | null => {
    try {
      return localStorage.getItem(TOLD_KEY);
    } catch {
      return null;
    }
  },
  write: (places: string): void => {
    try {
      localStorage.setItem(TOLD_KEY, places);
    } catch {
      // No room, or none allowed.
    }
  },
};

/** Looks at the page whenever something changed on it and it then stands still, and tells `client` what does not fit. */
export function watchMisfits(client: Pick<AppClient, "noteEvent">): void {
  const trial = (window as { __ompMisfits?: Trial }).__ompMisfits;
  const everyMs = trial?.everyMs ?? EVERY_MS;
  const stillMs = trial?.stillMs ?? STILL_MS;
  let touched = Number.NEGATIVE_INFINITY;
  let changed = true;
  const finds = new Finds<Misfit>(told);
  const trialFind = ({ kind, place, px, element }: Misfit): TrialFind => ({
    kind,
    place,
    px,
    width: window.innerWidth,
    words: (element.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 80),
  });
  if (trial !== undefined)
    trial.now = (root) => {
      const look = misfits(root);
      for (;;) {
        const step = look.next();
        if (step.done === true) return step.value.map(trialFind);
      }
    };

  // It hears one change and no more until the next look: a reply that streams in costs nothing.
  const changes = new MutationObserver(() => {
    changed = true;
    changes.disconnect();
  });
  const listen = (): void => {
    changed = false;
    changes.observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["class", "style", "hidden", "data-state", "aria-hidden"],
    });
  };
  const touch = (): void => {
    touched = performance.now();
  };
  const quietly = { capture: true, passive: true } as const;
  for (const kind of ["scroll", "wheel", "touchmove", "keydown", "pointerdown"] as const)
    document.addEventListener(kind, touch, quietly);
  window.addEventListener("resize", () => {
    touch();
    changed = true;
  });

  const done = (found: readonly Misfit[]): void => {
    const news = finds.seen(found);
    if (news === null) {
      window.setTimeout(tick, stillMs);
      return;
    }
    for (const one of news) {
      client.noteEvent({ type: "misfit", name: nameOf(one), px: one.px }, performance.now());
      trial?.found?.(trialFind(one));
    }
    listen();
    window.setTimeout(tick, everyMs);
  };

  const tick = (): void => {
    const began = performance.now();
    if (document.hidden || began - touched < stillMs || (!changed && !finds.wantsSecond)) {
      finds.forget();
      window.setTimeout(tick, began - touched < stillMs ? stillMs : everyMs);
      return;
    }
    const look = misfits();
    let parts = 0;
    let pieces = 0;
    let ms = 0;
    const slice = (): void => {
      const from = performance.now();
      // A hand on the page while it was looked at: what was read is of two different screens.
      if (touched > began) {
        finds.forget();
        window.setTimeout(tick, stillMs);
        return;
      }
      for (;;) {
        const step = look.next();
        parts += 1;
        const held = performance.now() - from;
        if (step.done !== true && held < SLICE_MS) continue;
        pieces += 1;
        ms += held;
        if (step.done === true) {
          trial?.looked?.({ parts, pieces, ms });
          done(step.value);
        } else window.setTimeout(slice, 0);
        return;
      }
    };
    slice();
  };
  window.setTimeout(tick, stillMs);
}
