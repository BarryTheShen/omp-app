/**
 * `omp-app guide`: looks things up in the app's own guide (the pages of `docs/` for the people who use the app), for a
 * chat that has to know whether the app can do something, and for a person in a shell. The pages are built into the
 * command, so they tell of the version that runs.
 */
import agentAccess from "../../../../docs/agent-access.md" with { type: "text" };
import configuration from "../../../../docs/configuration.md" with { type: "text" };
import devices from "../../../../docs/devices.md" with { type: "text" };
import install from "../../../../docs/install.md" with { type: "text" };
import integrations from "../../../../docs/integrations.md" with { type: "text" };
import ios from "../../../../docs/ios.md" with { type: "text" };
import troubleshooting from "../../../../docs/troubleshooting.md" with { type: "text" };
import using from "../../../../docs/using.md" with { type: "text" };

/** The pages, the one that tells what the app does first. */
const PAGES: readonly string[] = [
  using,
  devices,
  configuration,
  integrations,
  agentAccess,
  ios,
  install,
  troubleshooting,
];

/** How many places are shown whole, and how many more are named. */
const SHOWN = 4;
const NAMED = 8;
/** A longer paragraph shows what stands around the words. */
const PLACE_MAX = 1_200;

/** Words that say nothing of what is looked for. */
const COMMON: ReadonlySet<string> = new Set(
  "a an and any are as at be by can do does for from get has have how i in is it its me my of on or set so that the them this to up use when with you your".split(
    " ",
  ),
);

/** One paragraph, list item, table row or block of code, and the headings it stands under. */
interface Place {
  readonly under: readonly string[];
  readonly text: string;
}

/** A page's title, its parts (its headings of the second level) and its places in order. */
interface Page {
  readonly title: string;
  readonly parts: readonly string[];
  readonly places: readonly Place[];
}

/** Markdown as plain words: links by what they say, headings and bold without their marks. */
const plain = (text: string): string =>
  text.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replaceAll("**", "");

export function pageOf(markdown: string): Page {
  const under: string[] = [];
  const parts: string[] = [];
  const places: Place[] = [];
  let block: string[] = [];
  let code = false;
  const end = (): void => {
    const text = plain(block.join("\n")).trim();
    if (text !== "") places.push({ under: [...under], text });
    block = [];
  };
  // (A build made on Windows has the pages with that system's line ends.)
  for (const line of markdown.split(/\r?\n/)) {
    // A comment stands for a check of the page, and nobody reads it.
    if (!code && /^<!--.*-->$/.test(line)) continue;
    if (/^\s*(```|~~~)/.test(line)) code = !code;
    const heading = code ? null : /^(#{1,6}) (.+)$/.exec(line);
    if (heading !== null) {
      end();
      const [, marks = "", name = ""] = heading;
      under.length = Math.min(under.length, marks.length - 1);
      under.push(plain(name));
      if (marks.length === 2) parts.push(plain(name));
      continue;
    }
    // A list's items and a table's rows each tell of one thing; an item keeps the list inside it.
    if (!code && (line.trim() === "" || /^(?:[-*]|\d+\.) /.test(line) || line.startsWith("|")))
      end();
    if (!/^\|[\s|:-]+\|$/.test(line)) block.push(line);
  }
  end();
  return { title: under[0] ?? "", parts, places };
}

/** A word's beginning that its other forms share: "reminders" and "reminder", "scheduled" and "schedule". */
const stemOf = (word: string): string => {
  for (const ending of [/(?:ing|ed|es|e|s)$/, /s$/]) {
    const stem = word.replace(ending, "");
    // Not "them" for "themes": it stands everywhere.
    if (stem.length >= 4 && !COMMON.has(stem)) return stem;
  }
  return word;
};

/** What to look for: each word's beginning, once, without the ones that say nothing unless there are no others. */
function sought(words: readonly string[]): readonly string[] {
  const all =
    words
      .join(" ")
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? [];
  const telling = all.filter((word) => !COMMON.has(word));
  return [...new Set((telling.length > 0 ? telling : all).map(stemOf))];
}

const startsAWord = (stem: string): RegExp => new RegExp(`(?<![\\p{L}\\p{N}])${stem}`, "iu");

/**
 * The places that have the words, best first. A word counts by how few places have it: "wake" says more than "every" of
 * what is looked for. A place has to have half of what the words say, its headings' own among them, or a third while there
 * are few; shorter ones come before long.
 */
export function findPlaces(pages: readonly Page[], words: readonly string[]): readonly Place[] {
  const places = pages.flatMap((page) => page.places);
  const has = sought(words).map((stem) => {
    const look = startsAWord(stem);
    const inText = places.map(({ text }) => look.test(text));
    const inHeads = places.map(({ under }) => look.test(under.join(" ")));
    const many = places.filter((_, at) => inText[at] || inHeads[at]).length;
    return { inText, inHeads, says: Math.log(1 + places.length / (1 + many)) };
  });
  const all = has.reduce((sum, { says }) => sum + says, 0);
  const ranked = places
    .map((place, at) => {
      const found = has.filter(({ inText, inHeads }) => inText[at] || inHeads[at]);
      const heads = found.filter(({ inHeads }) => inHeads[at]);
      const said = found.reduce((sum, { says }) => sum + says, 0) / all;
      return {
        place,
        // One that only stands under the words tells of something else of theirs.
        said: found.some(({ inText }) => inText[at]) ? said : 0,
        weight: said + 0.1 * (heads.length / has.length) + 0.1 / (1 + place.text.length / 600),
      };
    })
    .filter(({ said }) => said >= 0.3)
    .toSorted((one, other) => other.weight - one.weight);
  const near = ranked.filter(({ said }) => said >= 0.5);
  return (near.length >= SHOWN ? near : ranked.slice(0, SHOWN)).map(({ place }) => place);
}

/** A long paragraph's sentences around the first of the words. */
function around(text: string, looks: readonly RegExp[]): string {
  if (text.length <= PLACE_MAX) return text;
  const at = Math.min(...looks.map((look) => text.search(look)).filter((found) => found >= 0));
  const from = at < PLACE_MAX / 2 ? 0 : text.lastIndexOf(". ", at - PLACE_MAX / 4) + 2;
  const to = text.indexOf(". ", from + PLACE_MAX);
  return `${from <= 2 ? "" : "… "}${text.slice(from <= 2 ? 0 : from, to < 0 ? undefined : to + 1)}${to < 0 ? "" : " …"}`;
}

const whereOf = ({ under }: Place): string => under.join(" › ");

/** What the guide covers: each page with its parts. */
const contents = (pages: readonly Page[]): string =>
  pages.map(({ title, parts }) => `${title}: ${parts.join(" · ")}`).join("\n");

/** What `omp-app guide <words>` prints. */
export function guideText(
  words: readonly string[],
  pages: readonly Page[] = PAGES.map(pageOf),
): string {
  if (words.length === 0)
    return `What the guide covers (omp-app guide <words> finds a place in it):\n\n${contents(pages)}`;
  const found = findPlaces(pages, words);
  if (found.length === 0)
    return `Nothing in the guide has “${words.join(" ")}”. Other words may find it; this is what it covers:\n\n${contents(pages)}`;
  const looks = sought(words).map(startsAWord);
  const more = [...new Set(found.slice(SHOWN).map(whereOf))];
  const whole = found.some(({ under, text }) =>
    looks.every((look) => look.test(text) || look.test(under.join(" "))),
  );
  return [
    // Else four places that have a word of it each read as if the app could do it.
    ...(whole
      ? []
      : [
          `No place in the guide has all of “${words.join(" ")}”. The nearest, which may tell of something else:`,
        ]),
    ...found.slice(0, SHOWN).map((place) => `${whereOf(place)}\n${around(place.text, looks)}`),
    ...(more.length === 0
      ? []
      : [
          `Also under: ${more.slice(0, NAMED).join("; ")}${more.length > NAMED ? `; and ${more.length - NAMED} more` : ""}. More of its words narrow it.`,
        ]),
  ].join("\n\n");
}
