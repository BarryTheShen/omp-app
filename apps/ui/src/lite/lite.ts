import { type EmbedSettings, MESSAGE_HOST_PATTERN, type ThreadId } from "@omp-app/contracts";

/**
 * The lite view's address (#2843): the server serves the app's page there, and only there may the pages it is told of
 * (`OMP_APP_FRAME_ANCESTORS`) frame it, such as a notes app's side panel.
 */
const LITE_PATH = "/lite";

/** Whether this page is the lite view: one chat and its message box, for another app's side panel. */
export const isLiteView = (): boolean => window.location.pathname === LITE_PATH;

/** The mode the page that frames the lite view asks for (`?theme=light` or `?theme=dark`); null follows the system. */
export function liteThemeMode(): "light" | "dark" | null {
  const asked = new URLSearchParams(window.location.search).get("theme");
  return asked === "light" || asked === "dark" ? asked : null;
}

/**
 * The chat the lite view opens first (`?chat=<id>`): a host that keeps one chat per tab or document gives back the one
 * it showed there (the embed protocol's `ready` names it). Null, or a value that is no chat's id, opens a new chat.
 */
export function liteChat(search: string): ThreadId | null {
  const value = new URLSearchParams(search).get("chat")?.trim() ?? "";
  return /^[A-Za-z0-9._-]{1,128}$/.test(value) ? (value as ThreadId) : null;
}

/**
 * The full app, showing the chat (`#chat=<id>`, `takeLinkChat`) and the thread of its Workbench, when one is named; as it
 * was left for a chat with no id yet.
 */
export const fullAppAddress = (threadId: ThreadId | null, thread?: string): string =>
  threadId === null
    ? "/"
    : `/#${new URLSearchParams({ chat: threadId, ...(thread === undefined ? {} : { thread }) })}`;

/**
 * The desktop app's link for the chat (`omp-app://chat/<id>?server=<origin>`), or for the server alone while the chat
 * has no id yet: the system hands it to the desktop app, which shows the chat in its window on that server, and only
 * for a server it opens already (`apps/desktop/src-tauri/src/chat_link.rs`).
 */
export function desktopAppLink(threadId: ThreadId | null, origin: string): string {
  const server = `server=${encodeURIComponent(origin)}`;
  return threadId === null
    ? `omp-app://open?${server}`
    : `omp-app://chat/${encodeURIComponent(threadId)}?${server}`;
}

/** Where the lite view's arrow opens the full app: a browser tab, or the desktop app. */
export type FullAppPlace = "browser" | "desktop";

const FULL_APP_PLACE = "omp-app.lite.fullAppPlace";

/** The place this panel chose last; a browser tab until it chooses. */
export function fullAppPlace(storage: Pick<Storage, "getItem"> | null): FullAppPlace {
  try {
    return storage?.getItem(FULL_APP_PLACE) === "desktop" ? "desktop" : "browser";
  } catch {
    return "browser";
  }
}

/** Keeps the place chosen, for the panel's next loads; a storage the browser refuses keeps nothing. */
export function keepFullAppPlace(
  storage: Pick<Storage, "setItem"> | null,
  place: FullAppPlace,
): void {
  try {
    storage?.setItem(FULL_APP_PLACE, place);
  } catch {
    // A frame without storage: the choice holds for this load.
  }
}

/** What the framing app may set for its assistant (#2845); null keeps the app's own. */
export interface LiteChoices {
  /** The empty chat's greeting (`?greeting=`), in place of "What are we working on?". */
  readonly greeting: string | null;
  /** Rows under the greeting that send their text (`?suggest=a|b|c`); none when none are given. */
  readonly suggestions: readonly string[];
  /** The empty message box's text (`?placeholder=`), in place of "Write a message". */
  readonly placeholder: string | null;
}

const MAX_GREETING = 120;
const MAX_PLACEHOLDER = 80;
const MAX_SUGGESTION = 60;
const MAX_SUGGESTIONS = 5;

/**
 * The framing app's greeting, suggestions and placeholder from the address, read once at load. A text is trimmed; one
 * that is empty or longer than its limit is ignored (a greeting 120 characters, a placeholder 80, a suggestion 60), and
 * at most the first 5 different suggestions are kept.
 */
export function liteChoices(search: string): LiteChoices {
  const params = new URLSearchParams(search);
  const text = (name: string, max: number): string | null => {
    const value = (params.get(name) ?? "").trim();
    return value === "" || value.length > max ? null : value;
  };
  const suggestions = new Set<string>();
  for (const each of (params.get("suggest") ?? "").split("|")) {
    const value = each.trim();
    if (value === "" || value.length > MAX_SUGGESTION) continue;
    suggestions.add(value);
    if (suggestions.size === MAX_SUGGESTIONS) break;
  }
  return {
    greeting: text("greeting", MAX_GREETING),
    suggestions: [...suggestions],
    placeholder: text("placeholder", MAX_PLACEHOLDER),
  };
}

/** The address's choices with the framing page's settings over them (`lite/embed.ts`); an empty text clears one. */
export function withEmbedChoices(base: LiteChoices, settings: EmbedSettings): LiteChoices {
  return {
    greeting: settings.greeting === undefined ? base.greeting : settings.greeting || null,
    suggestions: settings.suggestions ?? base.suggestions,
    placeholder:
      settings.placeholder === undefined ? base.placeholder : settings.placeholder || null,
  };
}

/**
 * The app that frames the lite view (`?host=siyuan`): each message sent from it carries the name, so that app's
 * extensions add what it has open only to messages sent from its side panel, and their lines for it show only here.
 * Null without one, or for one that is not an app's name (lowercase letters, digits and dashes, 32 at most).
 */
export function liteHost(search: string): string | null {
  const value = new URLSearchParams(search).get("host");
  return value !== null && MESSAGE_HOST_PATTERN.test(value) ? value : null;
}

/** This page's app: the lite view's `host`, read once at load; null in the full app, and outside a browser. */
export const pageHost: string | null =
  typeof window !== "undefined" && isLiteView() ? liteHost(window.location.search) : null;
