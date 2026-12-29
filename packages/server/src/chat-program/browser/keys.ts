/** A key as Chrome's protocol is told of it. */
export interface Key {
  readonly key: string;
  readonly code: string;
  readonly windowsVirtualKeyCode: number;
  /** What it writes, with no other key held. */
  readonly text?: string;
  readonly modifiers: number;
}

const NAMED: Readonly<Record<string, readonly [code: string, number: number, text?: string]>> = {
  Enter: ["Enter", 13, "\r"],
  Tab: ["Tab", 9],
  Escape: ["Escape", 27],
  Backspace: ["Backspace", 8],
  Delete: ["Delete", 46],
  ArrowLeft: ["ArrowLeft", 37],
  ArrowUp: ["ArrowUp", 38],
  ArrowRight: ["ArrowRight", 39],
  ArrowDown: ["ArrowDown", 40],
  Home: ["Home", 36],
  End: ["End", 35],
  PageUp: ["PageUp", 33],
  PageDown: ["PageDown", 34],
  " ": ["Space", 32, " "],
};
const HELD: Readonly<Record<string, number>> = { Alt: 1, Control: 2, Meta: 4, Shift: 8 };

/** One letter as its key. */
export function letterKey(letter: string, modifiers = 0): Key {
  const upper = letter.toUpperCase();
  const code = /^[A-Z]$/.test(upper)
    ? `Key${upper}`
    : /^\d$/.test(letter)
      ? `Digit${letter}`
      : (NAMED[letter]?.[0] ?? "");
  return {
    key: letter,
    code,
    windowsVirtualKeyCode: code === "" ? 0 : upper.charCodeAt(0),
    // With Control held a letter writes nothing.
    ...((modifiers & ~(HELD.Shift ?? 0)) === 0 ? { text: letter } : {}),
    modifiers,
  };
}

/** A key by its name in the web's own words ("Enter", "Control+a"); undefined: there is none of that name. */
export function keyNamed(name: string): Key | undefined {
  const parts = name === "+" ? ["+"] : name.split("+");
  const last = parts.pop() ?? "";
  let modifiers = 0;
  for (const held of parts) {
    const bit = HELD[held];
    if (bit === undefined) return undefined;
    modifiers |= bit;
  }
  const key = last === "Space" ? " " : last;
  const known = NAMED[key];
  if (known !== undefined) {
    const [code, windowsVirtualKeyCode, text] = known;
    return { key, code, windowsVirtualKeyCode, ...(text && { text }), modifiers };
  }
  return [...key].length === 1 ? letterKey(key, modifiers) : undefined;
}
