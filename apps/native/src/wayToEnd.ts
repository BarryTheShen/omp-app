/**
 * A long list's way to its end, for "Jump to latest" from further up.
 *
 * FlashList's own `scrollToEnd` stood still for half a second as it looked for the end, went close to it before the rows
 * there were on the screen, which was empty for a moment (the simulator's film, Dec 30), and only then glided. So the app
 * takes the list there itself, as it does to the top (`wayToTop.ts`): it goes on down through what is drawn, the rows at
 * the end are drawn meanwhile, and once they are there it glides to the end from a screen above.
 */
import type { FlashListRef } from "@shopify/flash-list";
import { FAR } from "./wayToTop";

/** iOS's glide for an app (0.3 seconds) is over by then. */
const GLIDES_MS = 400;
/** The rows' true heights may bring others to the end: how many layouts are waited for at most. */
const DRAWS = 5;
/**
 * The end may move on the way by this much (points) before the list is sent to it anew: each time the glide starts slowly
 * again, and with every line omp writes it would not get on. What is left is made up for at the end.
 */
const OFF = 120;

/** What it needs of the list. */
type ListToEnd = Pick<
  FlashListRef<unknown>,
  | "drawBottom"
  | "leaveWay"
  | "getAbsoluteLastScrollOffset"
  | "getChildContainerDimensions"
  | "getDrawnStretch"
  | "getFirstItemOffset"
  | "getWindowSize"
> & { readonly props: Pick<FlashListRef<unknown>["props"], "footHeight"> };

type Step =
  /** The rows at the end are being drawn; `far`: the list is taken to a screen above it then. */
  | { readonly name: "draws"; readonly far: boolean; readonly left: number }
  | { readonly name: "glides"; readonly goal: number };

export class WayToEnd {
  readonly #list: () => ListToEnd | null;
  readonly #scroll: (y: number, animated: boolean) => void;
  readonly #ended: () => void;
  #step: Step | null = null;
  #over: ReturnType<typeof setTimeout> | undefined;

  /** `ended`: the list is at its end, or about there. */
  constructor(
    list: () => ListToEnd | null,
    scroll: (y: number, animated: boolean) => void,
    ended: () => void,
  ) {
    this.#list = list;
    this.#scroll = scroll;
    this.#ended = ended;
  }

  /** The list is on its way: nothing else is to move it. */
  get goes(): boolean {
    return this.#step !== null;
  }

  begins(): void {
    this.stops();
    const list = this.#list();
    if (list === null) return;
    const at = list.getAbsoluteLastScrollOffset();
    const screen = list.getWindowSize().height;
    const far = this.#end(list) - at > FAR * screen;
    if (far) {
      const drawn = list.getDrawnStretch();
      const lowest = drawn === undefined ? at : list.getFirstItemOffset() + drawn.to - screen;
      this.#scroll(Math.max(at, lowest), true);
    }
    this.#draws(list, far, DRAWS);
  }

  /** The list laid its rows out. */
  laidOut(): void {
    const list = this.#list();
    const step = this.#step;
    if (list === null || step === null) return;
    if (step.name === "draws") {
      this.#draws(list, step.far, step.left);
      return;
    }
    // Older messages may land above, or the keyboard come up: the glide would go on to where the end was.
    const end = this.#end(list);
    // (Rows above turned out lower: iOS puts the list at its new end first and moves it up by the rows' difference after,
    // twice as far as they went. It is told where it belongs.)
    if (end < step.goal - 1) this.#draws(list, true, DRAWS);
    else if (end > step.goal + OFF) this.#glides(end);
  }

  /** It is over, or something else takes the list. */
  stops(): void {
    clearTimeout(this.#over);
    if (this.#step === null) return;
    this.#step = null;
    this.#list()?.leaveWay();
  }

  #end(list: ListToEnd): number {
    const rowsEnd = list.getFirstItemOffset() + list.getChildContainerDimensions().height;
    const foot = list.props.footHeight?.() ?? 0;
    return Math.max(0, rowsEnd + foot - list.getWindowSize().height);
  }

  /** Where the last of the way begins: a screen above the end, or where the list is once it is nearer. */
  #from(list: ListToEnd): number {
    const end = this.#end(list);
    const at = list.getAbsoluteLastScrollOffset();
    const above = Math.max(0, end - list.getWindowSize().height);
    return at > above && at < end ? at : above;
  }

  #draws(list: ListToEnd, far: boolean, left: number): void {
    const from = far ? this.#from(list) : undefined;
    this.#step = { name: "draws", far, left: left - 1 };
    if (list.drawBottom(from) && left > 0) return;
    if (from !== undefined) this.#scroll(from, false);
    this.#glides(this.#end(list));
  }

  #glides(goal: number): void {
    this.#step = { name: "glides", goal };
    this.#scroll(goal, true);
    clearTimeout(this.#over);
    this.#over = setTimeout(() => {
      this.stops();
      this.#ended();
    }, GLIDES_MS);
  }
}
