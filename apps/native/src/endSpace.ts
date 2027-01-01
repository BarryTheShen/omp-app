/**
 * The end of a chat's list while omp works: for a reader who follows it, its lines only go up, as new ones come in, and
 * for one a little above they stay. What the end loses (a "thinking…" that gives way to a reply, a call that joins its
 * group) stays as room under the last row for the next ones (`EndRoom`, as the web's list has it), worked out as rows are
 * laid out, before they show, and drawn by the list's foot. On film (the simulator, Dec 27) the lines went down ten times
 * in one turn of 17 s, 207 pt in all.
 *
 * It also watches for lines that go down all the same: no probe saw them, as no finger is on the list then.
 */
import { type Drawn, EndRoom, type PlacedRow } from "../../ui/src/chat/endRoom";
import type { ListPlace } from "./swing";

/** The chat's list, as far as its end goes. */
export interface EndedList {
  /** The rows laid out, oldest first. */
  readonly rows: () => readonly { readonly key: string }[];
  /** A row's top and height, in points from the first row's top; its height is a guess until it was drawn once. */
  readonly layout: (
    row: number,
  ) =>
    | { readonly y: number; readonly height: number; readonly isHeightMeasured?: boolean }
    | undefined;
  /** Where the first row starts in what the list scrolls: under its header, and the room over a chat of a few lines. */
  readonly first: () => number;
  /** The list's own height, the message box that floats over its foot included. */
  readonly height: () => number;
  /** Whether the reader follows the end. */
  readonly following: () => boolean;
  /** Whether the list stands at its end, by what it told last: its new height at once, its way to the new end only later. */
  readonly atEnd: () => boolean;
  /** Whether nothing else has it: no finger, and no place it is held at. */
  readonly free: () => boolean;
}

/** Between the last row and the message box. */
const GAP = 12;
/** The box, the chat's width or the size of its type changed this long before: the lines move with it. */
const MOVED_MS = 1_000;
/** The box empties this soon after its message was sent. */
const SENT_MS = 1_000;
/** A line lower by less is a rounding. */
const LEAST_PT = 8;
/** The list's place follows rows that turned out shorter this soon. */
const FOLLOWS_MS = 500;
/**
 * Lines that are back where they were this soon never showed lower: no picture is taken of them on any screen. As what
 * stands over a chat's first message gets shorter, iOS takes the list back twice for it, and is then told to go to the end
 * (film and trace of the simulator, Jan 1: 44 pt told, and nothing moved).
 */
const SEEN_MS = 8;
/** At most this many are told in a minute. */
const MOST_A_MINUTE = 10;

/** The list as one pass laid it out. */
interface Laid extends Drawn {
  /** The list goes to its end with it. */
  readonly brought: boolean;
  /** The task that laid it out is over: the screen has it, for as long as the next one takes at least. */
  handed: boolean;
}

export class EndSpace {
  readonly #list: EndedList;
  readonly #tell: (px: number) => void;
  readonly #room = new EndRoom();
  readonly #hearers = new Set<() => void>();
  #px = 0;
  #box: number;
  /** The list as it was laid out last, for the next layout to go by once the screen has it. */
  #laid: Laid | null = null;
  /** Where the list stood at the last scroll event that was not the reader's, and the rows it showed. */
  #was: {
    readonly place: ListPlace;
    readonly first: number;
    readonly rows: readonly PlacedRow[];
  } | null = null;
  /** By how much the rows above the end turned out shorter, until the list's place has followed. */
  #shorter = { px: 0, at: Number.NEGATIVE_INFINITY };
  #movedAt = Number.NEGATIVE_INFINITY;
  #wrappedAt = Number.NEGATIVE_INFINITY;
  #sentAt = Number.NEGATIVE_INFINITY;
  #told: readonly number[] = [];
  /** How far lines went down just now, until it is told. */
  #down: number | null = null;

  /** `box`: the message box's height. `tell` hears of lines that went down by themselves, and how far. */
  constructor(list: EndedList, box: number, tell: (px: number) => void) {
    this.#list = list;
    this.#box = box;
    this.#tell = tell;
  }

  /** The room under the last row now. */
  get left(): number {
    return this.#px;
  }

  /** The height of the list's foot: the box's, the gap over it and the room. */
  readonly foot = (): number => this.#box + GAP + this.#px;
  readonly subscribe = (hear: () => void): (() => void) => {
    this.#hearers.add(hear);
    return () => this.#hearers.delete(hear);
  };

  /**
   * Rows have new places, and are not drawn there yet: the foot is drawn anew in the same commit as they are. A commit
   * after theirs left a gap that the end of the task before could fall into, on the main thread: the list went to the end
   * of the rows with the old foot, and back down with the new one (the simulator, Dec 28: 38 pt).
   */
  laidOut(): void {
    if (Date.now() - this.#wrappedAt < MOVED_MS) this.#anew();
    this.#shown();
    this.#draw();
    this.#note();
  }

  /** A message was sent from the box. */
  sent(): void {
    this.#sentAt = Date.now();
  }

  /** The message box has another height. */
  box(height: number): void {
    const px = height - this.#box;
    if (px === 0) return;
    this.#movedAt = Date.now();
    this.#shown();
    this.#box = height;
    if (px > 0) this.#room.give(px);
    else if (this.#list.following() && Date.now() - this.#sentAt < SENT_MS) this.#room.take(-px);
    if (!this.#draw()) this.#hear();
    this.#note();
  }

  /**
   * The chat takes another width, or its type another size: every row is laid out anew, and nothing of before holds for
   * them. iOS lays them out for another size of type by itself, at times after the app heard of it: the lower rows were
   * taken for lines that had gone, and a chat at its end stood half a screen over its message box (the simulator, Dec 30).
   */
  wraps(): void {
    this.#movedAt = Date.now();
    this.#wrappedAt = this.#movedAt;
    this.#anew();
  }

  #anew(): void {
    this.#laid = null;
    this.#room.clear();
  }

  /**
   * The reader's scroll came to rest, `below` points above the end: from here on the chat ends no higher than what they
   * see, and the room under that is gone.
   */
  rests(below: number): void {
    const end = this.#end();
    if (end === null) return;
    this.#laid = null;
    const view = this.#view();
    const top = end + this.#px - below - view;
    // (A chat may go on for thousands of rows under a reader far up, who has no part in its end.)
    const rows = below > view ? [] : this.#rowsFrom(top);
    this.#room.drawn({ room: this.#px, end, top, view, rows });
    this.#draw();
  }

  /** Something above the text grew by `by` within its row, and the list goes along with it (`useHoldBelow`). */
  grew(by: number): void {
    if (by >= 0) return;
    const now = Date.now();
    const due = now - this.#shorter.at < FOLLOWS_MS ? this.#shorter.px : 0;
    this.#shorter = { px: due - by, at: now };
  }

  /** Called at each scroll event; `finger`: the list moves by the reader's hand. */
  scrolled(place: ListPlace, finger: boolean): void {
    const was = this.#was;
    if (finger || !this.#list.following()) {
      this.#was = null;
      return;
    }
    const view = place.layoutMeasurement.height;
    // (On its way to the end from far up it shows none of the rows there.)
    const near = place.contentSize.height - place.contentOffset.y < 2 * view;
    const first = this.#list.first();
    const rows = near ? this.#rowsFrom(place.contentOffset.y - first) : [];
    this.#was = { place, first, rows };
    if (was === null || was.place.layoutMeasurement.height !== view) return;
    // The uppermost row that shows in both says how far the text went.
    const starts = new Map(rows.map(({ key, start }) => [key, start]));
    const before = was.rows.find(({ key }) => starts.has(key));
    if (before === undefined) return;
    const now = Date.now();
    // Rows further up take the height they have once they are drawn, less than was reckoned: the list goes back by the
    // difference, in this event or the next, and no line moves on the screen. (It does at each jump to the latest.) So it
    // does as the room over a chat of a few lines gives way to a reply: told as 50, 25, 25 and 14 pt down in one answer
    // whose lines never moved (the owner's phone, Dec 30).
    const less = was.first + before.start - first - (starts.get(before.key) ?? before.start);
    const due = now - this.#shorter.at < FOLLOWS_MS ? this.#shorter.px : 0;
    const shorter = Math.max(0, due + less);
    const back = was.place.contentOffset.y - place.contentOffset.y;
    this.#shorter = {
      px: Math.max(0, shorter - Math.max(0, back)),
      at: less > 0 ? now : this.#shorter.at,
    };
    const px = Math.round(back - shorter);
    if (this.#down !== null) {
      this.#down += px;
      return;
    }
    if (px < LEAST_PT || now - this.#movedAt < MOVED_MS) return;
    this.#down = px;
    setTimeout(() => this.#went(), SEEN_MS);
  }

  /** The lines went down, and stood there for as long as a picture of them takes. */
  #went(): void {
    const px = this.#down ?? 0;
    this.#down = null;
    if (px < LEAST_PT) return;
    const now = Date.now();
    this.#told = this.#told.filter((at) => now - at < 60_000);
    if (this.#told.length >= MOST_A_MINUTE) return;
    this.#told = [...this.#told, now];
    this.#tell(px);
  }

  /** Where the last row ends; null while it is not laid out. */
  #end(): number | null {
    const last = this.#list.layout(this.#list.rows().length - 1);
    return last === undefined ? null : last.y + last.height;
  }

  /** Works the room out for the rows as they are laid out now. Whether it changed. */
  #draw(): boolean {
    const end = this.#end();
    if (end === null) return false;
    const rows = this.#list.rows();
    // From the end: the rows it goes by are the last ones.
    const startOf = (key: PlacedRow["key"]) => {
      for (let at = rows.length - 1; at >= 0; at--)
        if (rows[at]?.key === key) return this.#list.layout(at)?.y;
      return undefined;
    };
    const px = Math.round(this.#room.roomFor(end, startOf));
    if (px === this.#px) return false;
    this.#px = px;
    this.#hear();
    return true;
  }

  #hear(): void {
    for (const hear of this.#hearers) hear();
  }

  /** How much of the list shows above the box. */
  #view(): number {
    return this.#list.height() - this.#box - GAP;
  }

  /**
   * The next layout goes by the last one, once the screen has it. However short: whether a picture was taken of one that
   * stood for 5 ms nobody can say here, and room for a row that was not seen is filled by the next one, where lines that
   * go down are seen.
   */
  #shown(): void {
    if (this.#laid?.handed === true && this.#brought()) this.#room.drawn(this.#laid);
  }

  /**
   * Whether what was laid out last shows with its end in view. A list that stood at its end is brought to the new one with
   * each layout, and tells so some 30 ms later: an empty reply that got its first word before that had been on the screen,
   * and the lines went down by the 12 points it had more (the owner's phone, Dec 28: 14 times in 5 minutes).
   */
  #brought(): boolean {
    return this.#list.free() && (this.#laid?.brought === true || this.#list.atEnd());
  }

  /** Keeps the rows at the end as they are laid out now, for a reader who follows it. */
  #note(): void {
    const end = this.#end();
    if (end === null || !this.#list.following()) return;
    const view = this.#view();
    const top = end + this.#px - view;
    const laid: Laid = {
      brought: this.#brought(),
      handed: false,
      room: this.#px,
      end,
      top,
      view,
      rows: this.#rowsFrom(top),
    };
    this.#laid = laid;
    // The list may lay out several times in one task until its rows stand; what it had meanwhile never shows.
    queueMicrotask(() => {
      laid.handed = true;
    });
  }

  /**
   * The rows from the one that lies across `top` to the last, as they are laid out now. None over one that was not drawn
   * yet: where they stand is a guess. A chat just opened has drawn its last row alone, and by what the others were
   * guessed too high it stood up to half a screen over its message box (the simulator, Dec 27).
   */
  #rowsFrom(top: number): readonly PlacedRow[] {
    const all = this.#list.rows();
    const rows: PlacedRow[] = [];
    for (let at = all.length - 1; at >= 0; at--) {
      const [row, layout] = [all[at], this.#list.layout(at)];
      if (row === undefined || layout?.isHeightMeasured !== true) break;
      rows.push({ key: row.key, start: layout.y });
      if (layout.y < top) break;
    }
    return rows.reverse();
  }
}
