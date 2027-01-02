import { brand } from "@omp-app/contracts/brand";
import { OMP } from "../ompName";

/**
 * The App page's own sections, for Settings search: omp's settings come with labels and descriptions to search, the
 * app's sections (Voice input, Devices…) did not, and searching "voice input" found nothing (live test, 2026-12-10).
 * Each has its title as the page shows it and the words someone might search it by; a match opens the App page at
 * its anchor (`appSectionAnchor`). The Qt app reads the same list (`apps/qt/tools/` makes its copy).
 */
export interface AppSection {
  readonly id: string;
  readonly title: string;
  readonly words: string;
  /** Only on a phone (Quick prompts). */
  readonly phoneOnly?: boolean;
  /** Not on a phone, which has no keyboard (Keys). */
  readonly notOnPhone?: boolean;
  /** Only on a server with more programs than omp to run a chat (New chats). */
  readonly choosesProgram?: boolean;
}

export const APP_SECTIONS: readonly AppSection[] = [
  {
    id: "version",
    title: "About and updates",
    words: `version ${brand.name} ${OMP} server omp-app release update newer newest look for check automatic install time what's new`,
  },
  { id: "setup", title: `Set up ${brand.name}`, words: "questions settings that fit setup wizard" },
  {
    id: "look",
    title: "Appearance",
    words: "theme style look light dark system every device all devices this device",
  },
  { id: "group-tools", title: "Group tool calls", words: "tool calls in a row one line" },
  { id: "themes", title: "Themes", words: "dark themes light themes colors gallery" },
  {
    id: "your-yes",
    title: "Actions that need approval",
    words:
      "what needs your yes permission approve allow ask first authority money delete list chats agents",
  },
  {
    id: "wake-ups",
    title: "Wake-ups",
    words:
      "wake up every day daily morning schedule set time repeat alarm chat by itself automatically",
  },
  {
    id: "watches",
    title: "Watches",
    words: "watch programs that go on keep running background stop looks after",
  },
  {
    id: "voice",
    title: "Voice input",
    words: "microphone mic speech transcription recordings dictation language",
  },
  { id: "notifications", title: "Notifications", words: "push bark iphone alerts" },
  { id: "quick-prompts", title: "Quick prompts", words: "phone prompts buttons", phoneOnly: true },
  { id: "server", title: "Server", words: "address connect another server link" },
  {
    id: "new-chats",
    title: "New chats",
    words: "new chats run on program start begin",
    choosesProgram: true,
  },
  { id: "search", title: "Search by meaning", words: "embedding semantic search chats" },
  { id: "devices", title: "Devices", words: "paired pair a new device remove rename" },
  { id: "debug-log", title: "Debug log", words: "log logs report problem" },
  {
    id: "keys",
    title: "Keyboard shortcuts",
    words: "keys hotkeys",
    notOnPhone: true,
  },
];

/**
 * The sections a search (already trimmed and lower-cased) finds: those named so first, then those that have it among their
 * words. `sections`: another app's own (the iPhone app has some the web app has not). `programs`: whether there is a program to choose for new chats.
 */
export function appSectionsMatching(
  needle: string,
  phone: boolean,
  sections: readonly AppSection[] = APP_SECTIONS,
  programs = false,
): readonly AppSection[] {
  if (needle === "") return [];
  const here = sections.filter(
    (section) =>
      (phone ? section.notOnPhone !== true : section.phoneOnly !== true) &&
      (programs || section.choosesProgram !== true),
  );
  const isNamed = ({ title }: AppSection): boolean => title.toLowerCase().includes(needle);
  return [
    ...here.filter(isNamed),
    ...here.filter((section) => !isNamed(section) && section.words.toLowerCase().includes(needle)),
  ];
}

const SHARING = "share services that chats start sharing shared ports addresses links";

/**
 * Whether a search (already trimmed and lower-cased) looks for the Ports panel's switch. It was a section of the App page
 * before, and is not one of omp's settings, so the results show it with the sections.
 */
export const findsSharing = (needle: string): boolean => needle !== "" && SHARING.includes(needle);

/** The element id of a section's place on the App page. */
export function appSectionAnchor(id: string): string {
  return `app-section-${id}`;
}
