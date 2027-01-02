/**
 * The parts of Settings → App, as its list shows them: those that belong together under each other. Each is a page of
 * its own; one long page of them all was nine screens to scroll through.
 */
import { OMP } from "../../../ui/src/ompName";

export interface AppPart {
  readonly id: string;
  readonly title: string;
}

const part = (id: string, title: string): AppPart => ({ id, title });

/** What the app is; how it looks and what one does with it; what it is connected to; what it runs on. */
export const APP_PARTS: readonly (readonly AppPart[])[] = [
  [part("version", "Version and updates")],
  [
    part("look", "Appearance"),
    part("voice", "Voice input"),
    part("quick-prompts", "Quick prompts"),
    part("notifications", "Notifications"),
  ],
  [
    part("connection", "Connection"),
    part("devices", "Devices"),
    part("your-yes", "Actions that need approval"),
    part("sharing", "Sharing"),
  ],
  [
    part("new-chats", "New chats"),
    part("omp", OMP),
    part("wake-ups", "Wake-ups"),
    part("watches", "Watches"),
    part("search", "Search by meaning"),
    part("debug-log", "Debug log"),
  ],
];

/** The sections a search finds (`phoneSections.ts`) that stand on another part's page. */
const ON_PAGE_OF: Readonly<Record<string, string>> = {
  "group-tools": "look",
  server: "connection",
  stay: "connection",
};

/** The part a section of the app's is on. */
export function partOf(section: string): AppPart {
  const id = ON_PAGE_OF[section] ?? section;
  const found = APP_PARTS.flat().find((each) => each.id === id);
  if (found === undefined) throw new Error(`There is no section ${section} in Settings → App.`);
  return found;
}
