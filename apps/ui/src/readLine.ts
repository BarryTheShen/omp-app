/**
 * The line that is read in a text that scrolls: the first one that is whole in the view. Found before anything changes,
 * and asked afterwards how far it went, so that the text can be put back by as much before the page shows it
 * (`stillText.ts`; the chat's own list, `chat/TranscriptList.tsx`).
 */

/** What stands in a text and gets its height later than the text: a diagram, a card, a widget, a picture. */
const LATE = "data-late";

/** Marks such a part of a text. */
export const markLate = (part: HTMLElement): void => part.setAttribute(LATE, "");

/** An edge that is held where it is. */
interface Edge {
  readonly of: Element | Range;
  readonly side: "top" | "bottom";
}

/** More parts than this, one after the other, are searched by halves: a long thread's entries, a long code's words. */
const MANY = 8;
/** A line that begins this little over the view counts as whole in it. */
const ROUNDING = 0.5;
/** How far a letter with no place of its own (a space at a line's end) is passed over for the next that has one. */
const BLANKS = 8;

const boxOf = (node: Node): DOMRect | null => {
  if (node instanceof Element) return node.getBoundingClientRect();
  if (!(node instanceof Text)) return null;
  const range = document.createRange();
  range.selectNodeContents(node);
  return range.getBoundingClientRect();
};

/** The first of `nodes` that ends under `top`; those with no height (a comment, a line break in the source) are none. */
function firstUnder(nodes: NodeListOf<ChildNode> | HTMLCollection, top: number): number {
  let [from, to] = [0, nodes.length];
  while (to - from > MANY) {
    const middle = (from + to) >> 1;
    let at = middle;
    let box: DOMRect | null = null;
    while (at < to) {
      box = boxOf(nodes[at] as Node);
      if (box !== null && box.height > 0) break;
      at += 1;
    }
    if (at === to || (box !== null && box.bottom > top)) to = middle;
    else from = at + 1;
  }
  return from;
}

/** The first letter of `text` whose line begins in the view. */
function lineIn(text: Text, top: number): Range | null {
  const letter = document.createRange();
  const place = (at: number): boolean => {
    for (let next = at; next < Math.min(at + BLANKS, text.length); next += 1) {
      letter.setStart(text, next);
      letter.setEnd(text, next + 1);
      const box = letter.getClientRects()[0];
      if (box !== undefined && box.height > 0) return box.top >= top - ROUNDING;
    }
    return false;
  };
  let [from, to] = [0, text.length];
  while (from < to) {
    const middle = (from + to) >> 1;
    if (place(middle)) to = middle;
    else from = middle + 1;
  }
  return from < text.length && place(from) ? letter : null;
}

/** A box whose text scrolls or is cut off in it: where that text stands says nothing of the text around the box. */
const cutsOff = (element: Element): boolean =>
  element.clientHeight > 0 &&
  element.scrollHeight > element.clientHeight + 1 &&
  getComputedStyle(element).overflowY !== "visible";

/** `letters`: down to a line within a paragraph; else a paragraph's own edge will do, which takes a tenth of the time. */
function edgesIn(element: Element, top: number, letters: boolean): readonly Edge[] | null {
  const nodes = letters ? element.childNodes : element.children;
  for (let at = firstUnder(nodes, top); at < nodes.length; at += 1) {
    const node = nodes[at] as Node;
    const box = boxOf(node);
    if (box === null || box.height === 0 || box.bottom <= top) continue;
    if (node instanceof Text) {
      const line = lineIn(node, top);
      if (line !== null) return [{ of: line, side: "top" }];
      continue;
    }
    if (!(node instanceof Element)) continue;
    if (box.top >= top - ROUNDING) return [{ of: node, side: "top" }];
    // From here on it begins over the view.
    const inside =
      node.getAttribute("aria-busy") === "true" || cutsOff(node)
        ? null
        : edgesIn(node, top, letters);
    if (node.hasAttribute(LATE)) {
      // It grows upwards, out of sight, and what is read under it stays. A widget that has the keys is the one read.
      const used = document.activeElement instanceof HTMLIFrameElement;
      const side = used && node.contains(document.activeElement) ? "top" : "bottom";
      return [...(inside ?? []), { of: node, side }];
    }
    if (inside !== null) return inside;
  }
  return null;
}

/** Where an edge is in the window; null when it is gone. */
function placeOf({ of, side }: Edge): number | null {
  const there = of instanceof Element ? of : of.startContainer;
  if (!there.isConnected) return null;
  const box = of.getClientRects()[0];
  if (box === undefined) return null;
  return side === "top" ? box.top : of.getBoundingClientRect().bottom;
}

/** The line that is read. */
export class ReadLine {
  #edges: readonly { readonly edge: Edge; readonly at: number }[];

  private constructor(edges: readonly Edge[], from: number) {
    this.#edges = ReadLine.#placed(edges, from);
  }

  static #placed(edges: readonly Edge[], from: number) {
    return edges.flatMap((edge) => {
      const at = placeOf(edge);
      return at === null ? [] : [{ edge, at: at - from }];
    });
  }

  /**
   * The line read in `text` by a view whose top is at `top` in the window; its place counts from `from`. `passing`: the
   * reader scrolls on, and the first paragraph that begins in the view stands for it where there is one.
   */
  static in(text: Element, top: number, from: number, passing: boolean): ReadLine | null {
    const edges = (passing ? edgesIn(text, top, false) : null) ?? edgesIn(text, top, true);
    return edges === null ? null : new ReadLine(edges, from);
  }

  /**
   * How far down it went since it was last asked, with its place counted from `from` again; null when it is gone.
   * A line within a part that is drawn anew is gone with it, and the part's own edge is what is held then.
   */
  moved(from: number): number | null {
    const first = this.#edges.find(({ edge }) => placeOf(edge) !== null);
    if (first === undefined) return null;
    const moved = (placeOf(first.edge) as number) - from - first.at;
    this.#edges = ReadLine.#placed(
      this.#edges.map(({ edge }) => edge),
      from,
    );
    return moved;
  }
}
