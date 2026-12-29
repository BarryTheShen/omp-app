/**
 * The web's App sections (`appSections.ts`) that this app's App screen has, and the ones only it has: a search in
 * Settings, or in the chat list, finds them by their title or words and opens the App screen at them (it found only
 * omp's settings: "voice" missed Voice input; live test, 2026-12-11). Themes, Set up, Workspaces and Keys are the
 * desktop's.
 */
import { APP_SECTIONS, type AppSection } from "../../../ui/src/settings/appSections";

const PHONE_SECTIONS = new Set([
  "version",
  "look",
  "group-tools",
  "voice",
  "quick-prompts",
  "server",
  "new-chats",
  "omp",
  "wake-ups",
  "watches",
  "search",
  "devices",
  "your-yes",
  "notifications",
  "sharing",
  "debug-log",
]);

export const SECTIONS: readonly AppSection[] = [
  ...APP_SECTIONS.filter((section) => PHONE_SECTIONS.has(section.id)),
  {
    id: "stay",
    title: "Stay connected",
    words: "connection disconnect background leave away minutes battery reconnect",
  },
];
