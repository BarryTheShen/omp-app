/**
 * A reply's reference to a passage of a web page (#149): a link with a text fragment, `<page>#:~:text=<start>,<end>`
 * (the browsers' own syntax). The panel asks the extension to show it (`reveal`): in a tab of the window already on
 * that page, the passage is found, brought to the middle and selected; else the link opens in a new tab, where the
 * browser highlights the passage itself.
 */

/** The page a passage is on (its address without the `#…`), and the words it starts and ends with. */
export interface Passage {
  readonly page: string;
  readonly start: string;
  readonly end?: string;
}

/** The address without its `#…`, for comparing a tab's page with a passage's. */
export const pageOf = (address: string): string => address.split("#")[0] ?? address;

/**
 * The passage a reference names, or null for an address that is not an http(s) page with a text fragment. The text
 * directive's optional `prefix-,` and `,-suffix` are context only and dropped; its parts are percent-decoded.
 */
export function passageOf(uri: string): Passage | null {
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const at = uri.indexOf(":~:text=");
  if (at === -1) return null;
  const directive = uri.slice(at + ":~:text=".length).split("&")[0] ?? "";
  const parts = directive.split(",").map((part) => {
    try {
      return decodeURIComponent(part);
    } catch {
      return part;
    }
  });
  if (parts[0]?.endsWith("-")) parts.shift();
  if (parts.at(-1)?.startsWith("-")) parts.pop();
  const [start, end] = parts;
  if (start === undefined || start.trim() === "") return null;
  return { page: pageOf(uri), start, ...(end === undefined || end.trim() === "" ? {} : { end }) };
}

/**
 * Runs in the page: finds the first passage from `start` to `end` (case aside), selects it and scrolls it to the
 * middle; false when the page lacks it. It must stand alone: the browser runs it in the page, without this module.
 */
export function showPassage(start: string, end: string): boolean {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const nodes: [Text, number][] = [];
  let text = "";
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    nodes.push([node, text.length]);
    text += node.data;
  }
  const lower = text.toLowerCase();
  const from = lower.indexOf(start.toLowerCase());
  if (from === -1) return false;
  let to = from + start.length;
  if (end !== "") {
    const last = lower.indexOf(end.toLowerCase(), to);
    if (last !== -1) to = last + end.length;
  }
  const at = (position: number): [Text, number] | null => {
    for (let i = nodes.length - 1; i >= 0; i--) {
      const [node, offset] = nodes[i] as [Text, number];
      if (offset <= position) return [node, Math.min(position - offset, node.data.length)];
    }
    return null;
  };
  const first = at(from);
  const last = at(to);
  if (first === null || last === null) return false;
  const range = document.createRange();
  range.setStart(first[0], first[1]);
  range.setEnd(last[0], last[1]);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
  first[0].parentElement?.scrollIntoView({ block: "center", behavior: "smooth" });
  return true;
}
