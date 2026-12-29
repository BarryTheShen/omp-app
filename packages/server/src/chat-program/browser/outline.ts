/**
 * A page as lines for a model, from what Chrome tells a screen reader of it: each thing's kind and name, a thing in another
 * set in under it, and for each that can be used a mark to name it by (`[e12]`: the number Chrome has for it, which it
 * keeps for as long as it is there).
 */

/** A thing of Chrome's accessibility tree (`Accessibility.getFullAXTree`), as far as it is read here. */
export interface Thing {
  readonly nodeId: string;
  readonly ignored?: boolean;
  readonly role?: Said;
  readonly name?: Said;
  readonly value?: Said;
  readonly properties?: readonly { readonly name: string; readonly value: Said }[];
  readonly childIds?: readonly string[];
  readonly backendDOMNodeId?: number;
}
interface Said {
  readonly value?: unknown;
}

/** One document of the page, with those that are framed in it by the number of the element that frames each. */
export interface PageDocument {
  /** The first is the document itself. */
  readonly things: readonly Thing[];
  /** What the marks of its things begin with, before the `e`. */
  readonly mark: string;
  readonly framed: ReadonlyMap<number, PageDocument>;
}

/** What a person works with. */
const USED = new Set([
  "button",
  "checkbox",
  "ColorWell",
  "combobox",
  "Date",
  "DateTime",
  "DisclosureTriangle",
  "InputTime",
  "link",
  "listbox",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "option",
  "radio",
  "searchbox",
  "slider",
  "spinbutton",
  "switch",
  "tab",
  "textbox",
  "treeitem",
]);
/** What is named after the words in it: they are not said twice. */
const NAMED_BY_WORDS = new Set([
  ...["button", "cell", "checkbox", "columnheader", "DisclosureTriangle", "gridcell", "heading"],
  ...["link", "menuitem", "menuitemcheckbox", "menuitemradio", "option", "radio", "row"],
  ...["rowheader", "switch", "tab", "tooltip", "treeitem"],
]);
/** What parts a page, and is said also without a name, unless there is one thing in it. */
const PARTS = new Set([
  ...["alert", "alertdialog", "article", "banner", "complementary", "contentinfo", "dialog"],
  ...["figure", "form", "grid", "group", "Iframe", "list", "listitem", "main", "menu", "menubar"],
  ...["navigation", "radiogroup", "region", "search", "status", "table", "tablist", "tabpanel"],
  ...["toolbar", "tree"],
]);
/** What says nothing itself; what is in it stands in its place. */
const SILENT = new Set([
  "generic",
  "none",
  "InlineTextBox",
  "LineBreak",
  "ListMarker",
  "RootWebArea",
]);
const NAME_LETTERS = 300;
const LINK_LETTERS = 100;

const clean = (said: Said | undefined): string => {
  const words = String(said?.value ?? "")
    .replace(/\s+/g, " ")
    .trim();
  return words.length > NAME_LETTERS ? `${words.slice(0, NAME_LETTERS)}…` : words;
};

/** What is true of a thing beside its kind and name. */
function states(thing: Thing): string {
  const said = (thing.properties ?? []).flatMap(({ name, value: { value } }) => {
    const on = `${value}` === "true";
    switch (name) {
      case "level":
        return [`level ${value}`];
      case "expanded":
        return [on ? "open" : "shut"];
      case "checked":
        return [on ? "checked" : value === "mixed" ? "partly checked" : "not checked"];
      case "pressed":
      case "selected":
      case "disabled":
      case "readonly":
      case "required":
      case "focused":
        return on ? [name] : [];
      case "invalid":
        return `${value}` === "false" ? [] : ["invalid"];
      default:
        return [];
    }
  });
  return said.length === 0 ? "" : ` (${said.join(", ")})`;
}

const addressOf = (thing: Thing | undefined): unknown =>
  thing?.properties?.find(({ name }) => name === "url")?.value.value;

/** Where a link leads, as short as it can be said on its page; nothing where its address is long. */
function leads(thing: Thing, page: Thing | undefined): string {
  const url = addressOf(thing);
  if (typeof url !== "string" || !/^https?:/.test(url)) return "";
  const { origin } = URL.parse(String(addressOf(page))) ?? {};
  const said =
    origin !== undefined && url.startsWith(`${origin}/`) ? url.slice(origin.length) : url;
  return said.length > LINK_LETTERS ? "" : ` → ${said}`;
}

/** The page's lines. `from`: only the thing with this number in the document itself, and what is in it. */
export function outlineOf(document: PageDocument, from?: number): string[] {
  const lines: string[] = [];
  const write = (shown: readonly Shown[], depth: number): void => {
    for (const { line, within } of shown) {
      lines.push(`${"  ".repeat(depth)}- ${line}`);
      write(within, depth + 1);
    }
  };
  write(shownOf(document, from), 0);
  return lines;
}

interface Shown {
  readonly line: string;
  readonly within: readonly Shown[];
  /** It is words alone: those side by side are one line. */
  readonly words?: true;
}

function shownOf(document: PageDocument, from?: number): readonly Shown[] {
  const { things, mark, framed } = document;
  const byId = new Map(things.map((thing) => [thing.nodeId, thing]));
  const first =
    from === undefined
      ? things[0]
      : things.find(({ backendDOMNodeId }) => backendDOMNodeId === from);

  /** `named`: it stands in what is named after its words. */
  const show = (thing: Thing, named: boolean): readonly Shown[] => {
    const role = String(thing.role?.value ?? "");
    const number = thing.backendDOMNodeId;
    const name = clean(thing.name);
    if (role === "StaticText")
      return named || name === "" ? [] : [{ line: name, within: [], words: true }];
    const hidden = thing.ignored === true;
    const used =
      !hidden &&
      (USED.has(role) ||
        (role !== "RootWebArea" &&
          thing.properties?.some((of) => of.name === "focusable" && of.value.value === true)));
    const says = !hidden && name !== "" && !SILENT.has(role) && !named;
    const frames = number === undefined ? undefined : framed.get(number);
    const within = [
      ...joined(
        (thing.childIds ?? []).flatMap((id) => {
          const child = byId.get(id);
          return child === undefined
            ? []
            : show(child, (named || (name !== "" && NAMED_BY_WORDS.has(role))) && !frames);
        }),
      ),
      ...(frames === undefined ? [] : shownOf(frames)),
    ];
    const parts = !hidden && PARTS.has(role) && !named && within.length > 1;
    if (!used && !says && !parts) return within;
    const value = clean(thing.value);
    const line = [
      role === "Iframe" ? "frame" : role,
      name === "" ? "" : ` ${JSON.stringify(name)}`,
      used && number !== undefined ? ` [${mark}e${number}]` : "",
      hidden ? "" : states(thing),
      role === "link" ? leads(thing, things[0]) : "",
      value === "" || value === name ? "" : `: ${value}`,
    ].join("");
    return [{ line, within }];
  };
  return first === undefined ? [] : joined(show(first, false));
}

/** Words side by side in one line. */
function joined(shown: readonly Shown[]): Shown[] {
  const all: Shown[] = [];
  for (const each of shown) {
    const last = all.at(-1);
    if (each.words && last?.words)
      all[all.length - 1] = { ...last, line: `${last.line} ${each.line}` };
    else all.push(each);
  }
  return all;
}
