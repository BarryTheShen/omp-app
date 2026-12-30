/**
 * What does not fit on the phone's screen, as the web page looks for it on itself (`apps/ui/src/perf/misfits.ts`): words
 * cut so short that nothing is left to tell them by, a short label or a plain word broken over two lines, words squeezed
 * into a narrow column, words or a button past the screen's side or past the edge of what holds them, a button half over
 * another. And what only the phone's lists can do, as they put each row in its place themselves: a row over the next.
 *
 * React Native can be asked where each part of the screen is, but not how wide a text would be with room. So this looks
 * by an estimate, a generous one, and what seems too narrow for its words is measured alone before it is told
 * (`MisfitMeasure.tsx`). Pure: the parts come from `screenParts.ts`.
 */

export type MisfitKind = "cut" | "broken" | "squeezed" | "covered" | "off";

export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** A part of the screen, as React Native lays it out. */
export interface Part {
  /** React Native's name for what it is: `View`, `Paragraph` (a text), `ScrollView`. */
  readonly kind: string;
  readonly props: Readonly<Record<string, unknown>>;
  /** Its style, flattened. */
  readonly style: Readonly<Record<string, unknown>>;
  /** Where it is on the screen; nothing wide or high for one that is not shown. */
  readonly box: () => Box;
  /** Whether something moved it out of its place: a drawer pulled aside, a panel on its way in, a row swiped. */
  readonly moved: () => boolean;
  readonly parts: () => readonly Part[];
  /** The words in it. */
  readonly words: () => string;
  /** Where, by the app's own names. */
  readonly place: () => string;
}

export interface Misfit {
  readonly kind: MisfitKind;
  readonly place: string;
  /** How much of it is missing (or how narrow its column is), in points. */
  readonly px: number;
}

/** How a text is set: what its width depends on. */
export interface TextLook {
  readonly style: Readonly<Record<string, unknown>>;
  readonly scales: boolean;
  readonly mostScale: number | undefined;
}

/** Words that seem to have too little room: `judge` says what is wrong once their whole width is known. */
export interface Suspect {
  readonly words: string;
  readonly look: TextLook;
  readonly judge: (whole: number) => Misfit | null;
}

/** An ellipsis that leaves fewer characters than this of a longer text leaves nothing to tell it by. */
const LEAST_SHOWN = 8;
/** A label this short belongs on one line. */
const LABEL_CHARS = 12;
/** More lines than this in a column narrower than this are words squeezed into it. */
const COLUMN_LINES = 4;
const COLUMN_PT = 110;
/** What may be past an edge: a rounding, a hairline; and what two buttons may share. */
const EDGE_PT = 2;
const SHARED_PT = 4;
/** What the estimate of a text's width may be short by. */
const SPARE = 1.2;

/** Parts whose inside is drawn by something else, or is as long as it is and scrolls in itself. */
const DRAWN_ELSEWHERE = /^(RNCWebView|TextInput|Image|RNSVG|Enriched|SymbolModule|Glass|Lottie)/;
/** What sets a text's width, of its style. */
const TEXT_STYLE = [
  "fontFamily",
  "fontSize",
  "fontStyle",
  "fontVariant",
  "fontWeight",
  "letterSpacing",
  "lineHeight",
  "textTransform",
] as const;
const CONTROL_ROLES = new Set(["button", "switch", "tab", "checkbox", "radio", "link", "menuitem"]);
/** Written without spaces: broken anywhere. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;
/** A word anyone expects whole on its line, with nothing beside it but a space or a sentence's mark. */
const PLAIN_WORD = /(?<=^|[\s"“‘(])\p{L}{4,14}(?=$|[\s"”’).,:;!?…])/gu;

/** One side of what is left to see of something, and whether what is past it can be scrolled to. */
interface Side {
  readonly at: number;
  readonly open: boolean;
}
interface Frame {
  readonly left: Side;
  readonly right: Side;
  readonly top: Side;
  readonly bottom: Side;
}

/** About how wide `words` are in the system's font at `size`: each letter by its kind. */
export function widthOf(words: string, size: number): number {
  let ems = 0;
  for (const letter of words) {
    const code = letter.codePointAt(0) ?? 0;
    if (code > 0x2e7f) ems += 1;
    else if (/[iljtfr.,:;'|!()[\] ]/.test(letter)) ems += 0.3;
    else if (/[mwMW@%]/.test(letter)) ems += 0.88;
    else if (/[A-Z]/.test(letter)) ems += 0.67;
    else ems += 0.57;
  }
  return ems * size;
}

const within = (one: Side, at: number, rolls: boolean, most: boolean): Side => {
  const tighter = most ? at < one.at : at > one.at;
  if (rolls) return { at: tighter ? at : one.at, open: true };
  return tighter ? { at, open: false } : one;
};

/** How far `box` is past a side of `frame` that nothing scrolls. */
function past(box: Box, frame: Frame): number {
  const over = [
    frame.left.open ? 0 : frame.left.at - box.x,
    frame.right.open ? 0 : box.x + box.width - frame.right.at,
    frame.top.open ? 0 : frame.top.at - box.y,
    frame.bottom.open ? 0 : box.y + box.height - frame.bottom.at,
  ];
  return Math.max(0, ...over);
}

/** Whether something of `box` shows within `frame`. */
const shows = (box: Box, frame: Frame): boolean =>
  Math.min(box.x + box.width, frame.right.at) - Math.max(box.x, frame.left.at) >= 2 &&
  Math.min(box.y + box.height, frame.bottom.at) - Math.max(box.y, frame.top.at) >= 2;

const number = (value: unknown, otherwise: number): number =>
  typeof value === "number" && Number.isFinite(value) ? value : otherwise;

/** What a text's own padding leaves of its box for the words. */
function roomIn(box: Box, style: Part["style"]): Box {
  const all = number(style.padding, 0);
  const across = number(style.paddingHorizontal, all);
  const down = number(style.paddingVertical, all);
  const left = number(style.paddingLeft, across);
  const top = number(style.paddingTop, down);
  return {
    x: box.x + left,
    y: box.y + top,
    width: box.width - left - number(style.paddingRight, across),
    height: box.height - top - number(style.paddingBottom, down),
  };
}

/** What is wrong with a text, or seems to be. */
function wordsOf(part: Part, frame: Frame, typeScale: number): Misfit | Suspect | null {
  const words = part.words().trim();
  if (words === "") return null;
  const { props, style } = part;
  const box = roomIn(part.box(), style);
  if (box.width < 1 || box.height < 1 || !shows(box, frame)) return null;
  if (props.adjustsFontSizeToFit === true) return null;
  const say = (kind: MisfitKind, px: number): Misfit => ({
    kind,
    place: part.place(),
    px: Math.round(px),
  });

  const scales = props.allowFontScaling !== false;
  const most = props.maxFontSizeMultiplier;
  const mostScale = typeof most === "number" && most >= 1 ? most : undefined;
  const scale = scales ? Math.min(typeScale, mostScale ?? typeScale) : 1;
  const size = number(style.fontSize, 14) * scale;
  const line = number(style.lineHeight, 0) * scale || size * 1.2;
  const lines = Math.round(box.height / line);
  const look: TextLook = {
    style: Object.fromEntries(
      TEXT_STYLE.flatMap((name) => (style[name] === undefined ? [] : [[name, style[name]]])),
    ),
    scales,
    mostScale,
  };

  // Below or above what holds it: a text of a line or two is meant to be read whole; a longer one is folded there.
  const { left: _, right: __, ...ends } = frame;
  const cutAcross = past(box, { ...ends, left: OPEN, right: OPEN });
  if (cutAcross > EDGE_PT && lines <= 2) return part.moved() ? null : say("cut", cutAcross);

  // Past a side of what holds it: by the words, as their box may be wider than they are.
  const beside = past(box, { left: frame.left, right: frame.right, top: OPEN, bottom: OPEN });
  if (beside > EDGE_PT) {
    if (part.moved()) return null;
    return {
      words: words.split("\n").reduce((one, two) => (two.length > one.length ? two : one)),
      look,
      judge: (whole) => {
        const over = beside - (style.textAlign === "center" ? 0 : Math.max(0, box.width - whole));
        return over > EDGE_PT ? say("cut", over) : null;
      },
    };
  }

  const limit = number(props.numberOfLines, 0);
  if (limit >= 1) {
    const room = box.width * limit;
    if (widthOf(words, size) * SPARE <= room) return null;
    return {
      words: words.replace(/\n/g, " "),
      look,
      judge: (whole) => {
        if (whole <= room + 1) return null;
        const shown = Math.floor((words.length * room) / whole) - 1;
        return shown < LEAST_SHOWN ? say("cut", whole - room) : null;
      },
    };
  }
  if (lines < 2 || words.includes("\n")) return null;
  // (A label that has room is as high as what stands beside it: the ✓ before a notice's two lines.)
  if (words.length <= LABEL_CHARS && !UNSPACED.test(words))
    return {
      words,
      look,
      judge: (whole) => (whole > box.width + 1 ? say("broken", box.height - line) : null),
    };
  if (lines > COLUMN_LINES && box.width < COLUMN_PT && /\s/.test(words))
    return say("squeezed", box.width);
  const word = (words.match(PLAIN_WORD) ?? []).reduce(
    (one, two) => (two.length > one.length && !UNSPACED.test(two) ? two : one),
    "",
  );
  if (word === "" || widthOf(word, size) * SPARE <= box.width) return null;
  return {
    words: word,
    look,
    judge: (whole) => (whole > box.width + 1 ? say("broken", whole - box.width) : null),
  };
}
const OPEN: Side = { at: 0, open: true };

/** Whether a finger can press `part`. */
const isControl = ({ props }: Part): boolean =>
  props.accessible === true &&
  props.accessibilityElementsHidden !== true &&
  (typeof props.onClick === "function" ||
    CONTROL_ROLES.has(String(props.accessibilityRole ?? props.role)));

/** A button, as far as it shows, and what it stands in. */
interface Control {
  readonly part: Part;
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
  /** The nearest part that floats over the rest, and the nearest that scrolls. */
  readonly layer: Part;
  readonly scrolls: Part | null;
  readonly holder: Control | null;
}

const isIn = (one: Control, other: Control): boolean => {
  for (let at = one.holder; at !== null; at = at.holder) if (at === other) return true;
  return false;
};
const lies = (small: Control, large: Control): boolean =>
  small.left >= large.left - 1 &&
  small.right <= large.right + 1 &&
  small.top >= large.top - 1 &&
  small.bottom <= large.bottom + 1;

/** How far one of two buttons lies half over the other; 0 where they are apart, or it is meant. */
function overlap(one: Control, other: Control): number {
  const across = Math.min(one.right, other.right) - Math.max(one.left, other.left);
  const down = Math.min(one.bottom, other.bottom) - Math.max(one.top, other.top);
  if (across <= SHARED_PT || down <= SHARED_PT) return 0;
  if (one.layer !== other.layer || one.scrolls !== other.scrolls) return 0;
  // A row with a button of its own.
  if (isIn(one, other) || isIn(other, one) || lies(one, other) || lies(other, one)) return 0;
  return Math.min(across, down);
}

/** A row a list put in its place, by how FlashList sets each of its own (`ViewHolder.tsx`). */
const isRow = ({ style }: Part): boolean =>
  style.position === "absolute" &&
  style.flexDirection === "column" &&
  typeof style.top === "number" &&
  style.opacity !== 0;

/** What a row shows, by the first of the app's own parts in it. */
function shownIn(row: Part): string {
  const list = row.place();
  let at: Part | undefined = row;
  while (at !== undefined && at.place() === list) at = at.parts()[0];
  return (at ?? row).place();
}

/** Of a list's rows that lie over each other, the two that do so the most, as far as they show. */
function rowOver(rows: readonly Part[], frame: Frame): Misfit | null {
  const placed = rows
    .map((row) => ({ row, box: row.box() }))
    .filter(({ box }) => shows(box, frame));
  let most: { readonly px: number; readonly one: Part; readonly other: Part } | null = null;
  for (const [at, { row: one, box }] of placed.entries())
    for (const { row: other, box: next } of placed.slice(at + 1)) {
      const across = Math.min(box.x + box.width, next.x + next.width) - Math.max(box.x, next.x);
      const px = Math.min(box.y + box.height, next.y + next.height) - Math.max(box.y, next.y);
      if (across > SHARED_PT && px > SHARED_PT && px > (most?.px ?? 0)) most = { px, one, other };
    }
  if (most === null) return null;
  const over = shownIn(most.other).split(" › ").at(-1);
  return { kind: "covered", place: `${shownIn(most.one)} and ${over}`, px: Math.round(most.px) };
}

/** Whether nothing of `part` is there to see. */
const isHidden = ({ props, style }: Part): boolean =>
  style.display === "none" ||
  style.opacity === 0 ||
  props.accessibilityElementsHidden === true ||
  props.importantForAccessibility === "no-hide-descendants";

/**
 * Looks at `root`, one part of the screen a step: `next()` goes on, so a caller can stop between two and leave the app
 * to its person. `typeScale`: how much larger than normal the person has their type.
 */
export function* misfits(
  root: Part,
  screen: { readonly width: number; readonly height: number },
  typeScale: number,
): Generator<undefined, { readonly found: Misfit[]; readonly suspects: Suspect[] }> {
  const found: Misfit[] = [];
  const suspects: Suspect[] = [];
  const closed = (at: number): Side => ({ at, open: false });
  const whole: Frame = {
    left: closed(0),
    right: closed(screen.width),
    top: closed(0),
    bottom: closed(screen.height),
  };
  interface Around {
    readonly frame: Frame;
    readonly layer: Part;
    readonly scrolls: Part | null;
    readonly holder: Control | null;
  }
  const controls: Control[] = [];
  const stack: { readonly part: Part; readonly around: Around }[] = [
    { part: root, around: { frame: whole, layer: root, scrolls: null, holder: null } },
  ];
  for (let at = stack.pop(); at !== undefined; at = stack.pop()) {
    yield undefined;
    const { part } = at;
    let { frame, layer, scrolls, holder } = at.around;
    if (isHidden(part) || DRAWN_ELSEWHERE.test(part.kind)) continue;
    const { style } = part;
    if (part.kind === "Paragraph") {
      const one = wordsOf(part, frame, typeScale);
      if (one === null) continue;
      if ("judge" in one) suspects.push(one);
      else found.push(one);
      continue;
    }
    const presses = isControl(part);
    const rolls = part.kind === "ScrollView";
    const clips = rolls || style.overflow === "hidden" || style.overflow === "scroll";
    const floats = style.position === "absolute" || style.transform !== undefined;
    if (presses || clips || floats) {
      const box = part.box();
      // Nothing of it, or a drawer or a sheet that waits outside the screen.
      if (floats && box.width >= 1 && !shows(box, whole)) continue;
      if (floats) layer = part;
      if (presses && box.width >= 1 && shows(box, frame)) {
        const over = past(box, whole);
        // What covers a screen is no button in it: it lies over one that a drawer moved aside, and shuts the drawer.
        const covers = box.width >= screen.width - 1 && box.height >= screen.height / 2;
        if (over > EDGE_PT && past(box, frame) > EDGE_PT && !covers && !part.moved())
          found.push({ kind: "off", place: part.place(), px: Math.round(over) });
        holder = {
          part,
          left: Math.max(box.x, frame.left.at),
          right: Math.min(box.x + box.width, frame.right.at),
          top: Math.max(box.y, frame.top.at),
          bottom: Math.min(box.y + box.height, frame.bottom.at),
          layer,
          scrolls,
          holder,
        };
        controls.push(holder);
      }
      if (clips) {
        if (box.width < 1 || box.height < 1) continue;
        const across = rolls && part.props.horizontal === true;
        const down = rolls && !across;
        frame = {
          left: within(frame.left, box.x, across, false),
          right: within(frame.right, box.x + box.width, across, true),
          top: within(frame.top, box.y, down, false),
          bottom: within(frame.bottom, box.y + box.height, down, true),
        };
      }
      if (rolls) scrolls = part;
    }
    let parts = part.parts();
    // Of screens that lie over each other, the last is the one to see.
    if (part.kind === "RNSScreenStack")
      parts = parts.filter(({ kind }) => kind.startsWith("RNSScreen")).slice(-1);
    if (/^(ModalHostView|RNSScreen)/.test(part.kind)) layer = part;
    if (scrolls !== null) {
      const over = rowOver(parts.filter(isRow), frame);
      if (over !== null) found.push(over);
    }
    for (const one of parts) stack.push({ part: one, around: { frame, layer, scrolls, holder } });
  }
  for (const [at, one] of controls.entries()) {
    yield undefined;
    for (const other of controls.slice(at + 1)) {
      const px = overlap(one, other);
      if (px === 0) continue;
      const over = other.part.place().split(" › ").at(-1);
      found.push({
        kind: "covered",
        place: `${one.part.place()} and ${over}`,
        px: Math.round(px),
      });
    }
  }
  return { found, suspects };
}
