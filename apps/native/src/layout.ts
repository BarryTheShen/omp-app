/**
 * How the app's window is shared out, by its width alone and never by the device: under `WIDE_FROM` the phone's one
 * screen; from there on columns, as the web app's: the chat list at the left, one to three chats side by side, the side
 * panel at the right. What is open but does not fit is left out here, not closed: it is there again with the room.
 */

/** From this width on the window has columns; under it, it is the phone's. */
export const WIDE_FROM = 700;
/** From this width on the chat list starts shown; between `WIDE_FROM` and this it starts hidden. */
export const LIST_SHOWN_FROM = 1000;
export const LIST_WIDTH = 280;
export const PANEL_WIDTH = 380;
export const PANEL_MIN = 320;
export const PANEL_MAX = 520;
/** The least a chat takes. */
export const CHAT_MIN = 360;
/** The most chats side by side. */
export const CHATS_MOST = 3;
/** A chat's rows and its box are at most this wide, in the middle of a wider chat (the web's reading width). */
export const READING_WIDTH = 720;
/** The height of a chat's own header, with more than one side by side. */
export const CHAT_HEAD = 40;

/** The most a page's title takes in its bar: what a phone's buttons leave of it, and all that a wider page has over that. */
export const titleRoom = (page: number): number => Math.max(240, page - 162);

/** What the person has open, whether or not it fits. */
export interface LayoutAsk {
  readonly width: number;
  /** How many chats are open. */
  readonly chats: number;
  readonly list: boolean;
  readonly panel: boolean;
  /** Of the list and the panel, the one opened last: it stays when only one of them fits. */
  readonly newest: "list" | "panel";
  readonly panelWidth: number;
}

export interface Columns {
  /** False: the phone's layout; everything else is then as if nothing but one chat were open. */
  readonly wide: boolean;
  /** The chat list's width; 0 while it is not shown. */
  readonly list: number;
  /** The side panel's width; 0 while it is not shown. */
  readonly panel: number;
  /** The width between them, the chats'. */
  readonly room: number;
  /** How many chats show side by side. */
  readonly chats: number;
}

export const panelWidthWithin = (width: number): number =>
  Math.round(Math.min(PANEL_MAX, Math.max(PANEL_MIN, width)));

export function columnsFor(ask: LayoutAsk): Columns {
  const width = Math.floor(ask.width);
  if (width < WIDE_FROM) return { wide: false, list: 0, panel: 0, room: width, chats: 1 };
  let list = ask.list ? LIST_WIDTH : 0;
  let panel = ask.panel ? panelWidthWithin(ask.panelWidth) : 0;
  if (list > 0 && panel > 0 && width - list - PANEL_MIN < CHAT_MIN) {
    if (ask.newest === "list") panel = 0;
    else list = 0;
  }
  const open = Math.min(Math.max(ask.chats, 1), CHATS_MOST);
  if (panel > 0) {
    // The panel gives up some of its width, down to its least, where that lets one more open chat show.
    const most = Math.min(open, Math.floor((width - list - PANEL_MIN) / CHAT_MIN));
    panel = Math.min(panel, width - list - most * CHAT_MIN);
  }
  const room = width - list - panel;
  return { wide: true, list, panel, room, chats: Math.min(open, Math.floor(room / CHAT_MIN)) };
}

/** The least room for a page that has two columns of its own (Settings): its list, and as much as a chat takes. */
const TWO_COLUMNS_MIN = LIST_WIDTH + CHAT_MIN;

/**
 * The columns beside a page with two of its own, over the chats: where they leave it too little room, the panel is
 * covered by it, then the list. The chats under it keep their widths.
 */
export function besideTwoColumns(columns: Columns): Columns {
  if (!columns.wide || columns.room >= TWO_COLUMNS_MIN) return columns;
  const room = columns.room + columns.panel;
  return room >= TWO_COLUMNS_MIN
    ? { ...columns, panel: 0, room }
    : { ...columns, panel: 0, list: 0, room: room + columns.list };
}

/**
 * Which of the list and the panel stay open so that every open chat shows (`ask.chats` counts the one just opened
 * beside): both where there is room, else the list steps aside, else the panel, else both; where even that is not enough
 * for all, what shows the most of them.
 */
export function madeRoom(ask: LayoutAsk): { readonly list: boolean; readonly panel: boolean } {
  let best = { list: ask.list, panel: ask.panel };
  let shows = columnsFor(ask).chats;
  for (const tried of [
    { list: false, panel: ask.panel },
    { list: ask.list, panel: false },
    { list: false, panel: false },
  ]) {
    const { chats } = columnsFor({ ...ask, ...tried });
    if (chats <= shows) continue;
    best = tried;
    shows = chats;
  }
  return best;
}

/**
 * The chats' widths, whole points that add up to `room`: each by its share, none under `CHAT_MIN` (a room too narrow for
 * that is shared equally).
 */
export function chatWidths(room: number, shares: readonly number[]): number[] {
  const count = shares.length;
  if (count === 0) return [];
  const least = Math.min(CHAT_MIN, Math.floor(room / count));
  const widths = new Array<number>(count).fill(least);
  // Those whose share is under the least take the least; the others share what is left, until none is under it.
  let free = shares.map((_, index) => index);
  for (;;) {
    const left = room - least * (count - free.length);
    const total = free.reduce((sum, index) => sum + (shares[index] ?? 0), 0);
    const of = (index: number) =>
      total > 0 ? (left * (shares[index] ?? 0)) / total : left / free.length;
    const enough = free.filter((index) => of(index) >= least);
    if (enough.length === free.length || enough.length === 0) {
      for (const index of free) widths[index] = Math.max(least, Math.floor(of(index)));
      break;
    }
    free = enough;
  }
  // What rounding left over goes to the last of those above the least.
  const last = free.at(-1) ?? count - 1;
  const over = room - widths.reduce((sum, width) => sum + width, 0);
  widths[last] = (widths[last] ?? 0) + over;
  return widths;
}

/** The widths after the line between chat `line` and the next one was dragged `by` points; neither goes under the least. */
export function draggedWidths(widths: readonly number[], line: number, by: number): number[] {
  const left = widths[line];
  const right = widths[line + 1];
  if (left === undefined || right === undefined) return [...widths];
  const moved = Math.round(Math.min(right - CHAT_MIN, Math.max(CHAT_MIN - left, by)));
  return widths.map((width, index) =>
    index === line ? width + moved : index === line + 1 ? width - moved : width,
  );
}

/** The empty room at each side of a chat's rows and box, once the chat is wider than the reading width. */
export const gutterOf = (width: number): number => Math.max(0, (width - READING_WIDTH) / 2);

/**
 * At most the reading width, in the middle of whatever a row stands in. The room at its sides, reckoned from the chat's
 * new width, was taken off a row still laid out at the old one: as the side panel closed, the text had 340 points for a
 * moment, every reply was laid out twice as tall, and the chat went dark and thousands of points to and fro (an iPad,
 * 2026-12-28: 7,823 pt).
 */
export const atReadingWidth = {
  width: "100%",
  maxWidth: READING_WIDTH,
  alignSelf: "center",
} as const;
