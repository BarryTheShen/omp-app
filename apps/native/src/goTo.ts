/**
 * What the chat list's search finds besides chats: the app's own places, as the web's command search (Ctrl+K) finds its
 * commands. "usage" gives the side panel's Usage, "dark" the settings of how the app looks.
 */
import { PANEL_TABS, type PanelTab } from "./panelTabs";
import { type AppPart, partOf } from "./settings/appParts";
import { SECTIONS } from "./settings/phoneSections";

export type Place =
  | { readonly to: "Dashboard" | "Settings" }
  | { readonly to: "SettingsPart"; readonly part: AppPart }
  /** A tab of the side panel, which only a wide window has beside the chats. */
  | { readonly to: "panel"; readonly tab: PanelTab["id"] };

export interface NamedPlace {
  readonly label: string;
  /** More words it is found by. */
  readonly words: string;
  readonly icon: PanelTab["icon"];
  readonly place: Place;
  /** Only on a server with more programs than omp to run a chat. */
  readonly choosesProgram?: boolean;
}

const PLACES: readonly NamedPlace[] = [
  {
    label: "Dashboard",
    words: "overview statistics tasks to do todo usage speed briefing workbench questions",
    icon: "gauge.with.dots.needle.33percent",
    place: { to: "Dashboard" },
  },
  {
    label: "Settings",
    words: "options preferences omp",
    icon: "gearshape",
    place: { to: "Settings" },
  },
  ...PANEL_TABS.map(
    (tab): NamedPlace => ({
      label: `Side panel: ${tab.title}`,
      words: "",
      icon: tab.icon,
      place: { to: "panel", tab: tab.id },
    }),
  ),
  ...SECTIONS.map(
    (section): NamedPlace => ({
      label: `Settings: ${section.title}`,
      words: section.words,
      icon: "gearshape",
      place: { to: "SettingsPart", part: partOf(section.id) },
      ...(section.choosesProgram === true ? { choosesProgram: true } : {}),
    }),
  ),
];

/** How many show over the chats: the list is for chats. */
const MOST = 4;

const wordsOf = (text: string): readonly string[] =>
  text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== "");

/**
 * The places every typed word begins a word of: first those found by their names alone. `wide`: the side panel is there
 * to go to; `programs`: there is a program to choose for new chats.
 */
export function placesFound(
  typed: string,
  { wide, programs }: { readonly wide: boolean; readonly programs: boolean },
): readonly NamedPlace[] {
  const asked = wordsOf(typed);
  if (asked.length === 0) return [];
  const has = (words: readonly string[]): boolean =>
    asked.every((each) => words.some((word) => word.startsWith(each)));
  const there = PLACES.filter(
    ({ place, choosesProgram }) =>
      (wide || place.to !== "panel") && (programs || choosesProgram !== true),
  );
  const byName = there.filter(({ label }) => has(wordsOf(label)));
  const byWords = there.filter(
    (each) => !byName.includes(each) && has(wordsOf(`${each.label} ${each.words}`)),
  );
  return [...byName, ...byWords].slice(0, MOST);
}
