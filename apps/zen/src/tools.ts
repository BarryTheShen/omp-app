import type { EmbedToolResult, HostTool } from "@omp-app/embed";
import {
  clickTarget,
  hasText,
  type PageOutcome,
  type PageReading,
  readPage,
  refuseApp,
  scrollPage,
  type TranscriptReading,
  typeInto,
  videoTranscript,
} from "./page";
import type { Sites } from "./sites";

/**
 * The tabs one panel may act on, only while a reply the person began from it runs: the tab in front when they sent its
 * message (`bound`, which refuses otherwise; `Follower`), and the tabs the panel opened itself.
 */
export interface TabScope {
  readonly bound: number;
  readonly owned: ReadonlySet<number>;
  /** A tab this panel opened: from now on it may act on it. */
  own(tabId: number): void;
  /** The sites the chat may go to: every tool asks here before it acts on a page or opens an address. */
  readonly sites: Pick<Sites, "open" | "visit">;
}

/** What the tools need from the browser: Firefox's `browser`, or a stand-in in tests. */
export interface TabsApi {
  run<A extends unknown[], R>(tabId: number, func: (...args: A) => R, args: A): Promise<Awaited<R>>;
  get(tabId: number): Promise<browser.tabs.Tab>;
  /** A picture of that tab itself, not of whichever tab is visible when the picture is taken. */
  capture(tabId: number): Promise<string>;
  navigate(tabId: number, url: string): Promise<browser.tabs.Tab>;
  open(url: string, opener: number): Promise<browser.tabs.Tab>;
  sleep(ms: number): Promise<void>;
}

/** What a tool says on omp app's own pages: the page functions throw the same words (`page.ts`). */
export const OFF_LIMITS = "omp app's own pages are off limits to this panel.";

/** How much of a page's text `read_page` reads when not told, and at most. */
export const READ_DEFAULT_CHARS = 20_000;
export const READ_MAX_CHARS = 100_000;
const READ_LINKS = 100;
/** How much of a video's transcript `video_transcript` reads when not told, and at most. */
export const TRANSCRIPT_DEFAULT_CHARS = 30_000;
export const TRANSCRIPT_MAX_CHARS = 200_000;
/** The longest a `wait_for_text` waits. */
export const WAIT_MAX_MS = 30_000;

const TAB_PARAMETER = {
  type: "integer",
  description:
    "A tab this panel opened with open_tab. Leave it out to act on the tab the person had in front when they sent the message.",
} as const;

const objectOf = (properties: Record<string, unknown>, required: readonly string[] = []) => ({
  type: "object",
  properties: { ...properties, tab: TAB_PARAMETER },
  required,
  additionalProperties: false,
});

/**
 * The tab a call acts on: the one the chat is pointed at, or one it opened; any other is refused, and every one while no
 * reply the person began from the panel runs (`bound` refuses then).
 */
export function tabOf(scope: TabScope, args: Record<string, unknown>): number {
  const bound = scope.bound;
  const asked = args.tab;
  if (asked === undefined || asked === null || asked === bound) return bound;
  if (typeof asked === "number" && scope.owned.has(asked)) return asked;
  throw new Error(
    "This panel acts only on the tab in front when the message was sent and the tabs it opened with open_tab; that tab is neither.",
  );
}

function textArg(args: Record<string, unknown>, name: string): string | null {
  const value = args[name];
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new Error(`"${name}" is text.`);
  return value;
}

function requiredText(args: Record<string, unknown>, name: string): string {
  const value = textArg(args, name);
  if (value === null || value.trim() === "") throw new Error(`Say "${name}".`);
  return value;
}

function numberArg(args: Record<string, unknown>, name: string): number | null {
  const value = args[name];
  if (value === undefined || value === null) return null;
  if (typeof value !== "number" || !Number.isFinite(value))
    throw new Error(`"${name}" is a number.`);
  return value;
}

/** A web address the tools may go to: http or https only, never the browser's own pages or a script. */
export function webAddress(text: string): string {
  let url: URL;
  try {
    url = new URL(text.trim());
  } catch {
    throw new Error(`"${text}" is not a valid address.`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:")
    throw new Error("Only http and https addresses can be opened.");
  return url.href;
}

/** The origin of an address; null for one that has none. */
function originOf(address: string | undefined): string | null {
  try {
    return address === undefined ? null : new URL(address).origin;
  } catch {
    return null;
  }
}

/** The names a loopback address goes by: an app on this computer is the same app at each of them. */
const LOOPBACK_NAMES = ["localhost", "127.0.0.1", "[::1]"];

/**
 * omp app's own origins: its address and, for an app on this computer, the same scheme and port at the other loopback
 * names, which reach the same app. Its pages are off limits at each.
 */
export function appOrigins(app: string): readonly string[] {
  const url = new URL(app);
  if (!LOOPBACK_NAMES.includes(url.hostname)) return [url.origin];
  const port = url.port === "" ? "" : `:${url.port}`;
  return LOOPBACK_NAMES.map((name) => `${url.protocol}//${name}${port}`);
}

/** A web address that is not omp app's own: the panel's chat never goes to the app's pages. */
export function awayFromApp(address: string, app: string): string {
  if (appOrigins(app).includes(originOf(address) ?? "")) throw new Error(OFF_LIMITS);
  return address;
}

function outcome(result: PageOutcome): string {
  if ("error" in result) throw new Error(result.error);
  if ("leads" in result)
    throw new Error("The page changed while the person was asked: look at it again.");
  return result.done;
}

function readingText(reading: PageReading): string {
  const parts = [`Title: ${reading.title || "(none)"}`, `Address: ${reading.url}`];
  if (reading.selection !== "") parts.push(`Selected: ${reading.selection}`);
  parts.push("", reading.text === "" ? "(The page has no text.)" : reading.text);
  if (reading.truncated) parts.push("", "(The page has more text; ask for more with max_chars.)");
  if (reading.links.length > 0) {
    parts.push("", "Links:");
    for (const link of reading.links) parts.push(`- ${link.text || "(no words)"}: ${link.href}`);
  }
  return parts.join("\n");
}

/** `m:ss` (or `h:mm:ss`) for a time in seconds. */
function clockOf(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const [hours, minutes, rest] = [
    Math.floor(whole / 3600),
    Math.floor((whole % 3600) / 60),
    whole % 60,
  ];
  const two = (value: number): string => String(value).padStart(2, "0");
  return hours > 0 ? `${hours}:${two(minutes)}:${two(rest)}` : `${minutes}:${two(rest)}`;
}

export function transcriptText(reading: TranscriptReading): string {
  const where =
    reading.duration === null
      ? "no video on the page"
      : `video ${clockOf(reading.duration)} long, the person at ${clockOf(reading.at ?? 0)}`;
  const parts = [
    `Title: ${reading.title || "(none)"}`,
    `Address: ${reading.url}`,
    `(${where})`,
    "",
  ];
  if (reading.source === "")
    parts.push(
      "No transcript could be read here: the page shows none and the video has no caption track. The screenshot tool sees the video's picture.",
    );
  else if (reading.lines.length === 0)
    parts.push(
      `The transcript (${reading.source}, ${reading.total} lines) has none in that range.`,
    );
  else {
    parts.push(
      `Transcript (${reading.source}), ${reading.lines.length} of ${reading.total} lines:`,
      ...reading.lines,
    );
    if (reading.truncated)
      parts.push("", "(The range has more; ask for a later from_seconds, or more max_chars.)");
  }
  return parts.join("\n");
}

/** Waits until the tab has loaded, or for 30 seconds, whichever comes first. */
async function loaded(api: TabsApi, tabId: number): Promise<browser.tabs.Tab> {
  for (let waited = 0; waited < 30_000; waited += 250) {
    const tab = await api.get(tabId);
    if (tab.status === "complete") return tab;
    await api.sleep(250);
  }
  return api.get(tabId);
}

/**
 * The panel's tools: each acts on the panel's own tab, or on a tab it opened, and never on a page of omp app itself
 * (`app`, its origin, and `appOrigins`): a chat there could answer its own approvals, a pairing request or the settings.
 */
export function pageTools(scope: TabScope, api: TabsApi, app: string): HostTool[] {
  const blocked = appOrigins(app);
  /** The tab a tool acts on, once the chat may go to the site that tab shows. */
  const at = async (args: Record<string, unknown>, signal: AbortSignal): Promise<number> => {
    const tabId = tabOf(scope, args);
    await scope.sites.visit((await api.get(tabId)).url, signal);
    return tabId;
  };
  /**
   * Does something in the page that may lead to another site (a link, a form). There the page does nothing and says where
   * it leads: the person is asked, and only then it is done.
   */
  const leading = async (
    args: Record<string, unknown>,
    signal: AbortSignal,
    act: (tabId: number, open: readonly string[]) => Promise<PageOutcome>,
  ): Promise<string> => {
    const tabId = await at(args, signal);
    const first = await act(tabId, scope.sites.open());
    if (!("leads" in first)) return outcome(first);
    await scope.sites.visit(first.leads, signal);
    return outcome(await act(tabId, scope.sites.open()));
  };
  return [
    {
      name: "read_page",
      description:
        "Reads the page in the person's tab: its title, address, what is selected, its text and its links.",
      parameters: objectOf({
        max_chars: {
          type: "integer",
          minimum: 1_000,
          maximum: READ_MAX_CHARS,
          description: `How much of the page's text to read; ${READ_DEFAULT_CHARS} if left out.`,
        },
      }),
      run: async (args, signal) => {
        const asked = numberArg(args, "max_chars") ?? READ_DEFAULT_CHARS;
        const chars = Math.min(READ_MAX_CHARS, Math.max(1_000, Math.round(asked)));
        return readingText(
          await api.run(await at(args, signal), readPage, [blocked, chars, READ_LINKS]),
        );
      },
    },
    {
      name: "video_transcript",
      description:
        "Reads the transcript of the video on the person's page, with times ([m:ss] words): YouTube's own, or the video's captions. A stretch of it with from_seconds and to_seconds; all of it without.",
      parameters: objectOf({
        from_seconds: {
          type: "number",
          minimum: 0,
          description: "Where to start; the video's start if left out.",
        },
        to_seconds: {
          type: "number",
          minimum: 0,
          description: "Where to stop; the video's end if left out.",
        },
        max_chars: {
          type: "integer",
          minimum: 1_000,
          maximum: TRANSCRIPT_MAX_CHARS,
          description: `How much of it to read; ${TRANSCRIPT_DEFAULT_CHARS} if left out.`,
        },
      }),
      run: async (args, signal) => {
        const asked = numberArg(args, "max_chars") ?? TRANSCRIPT_DEFAULT_CHARS;
        const chars = Math.min(TRANSCRIPT_MAX_CHARS, Math.max(1_000, Math.round(asked)));
        return transcriptText(
          await api.run(await at(args, signal), videoTranscript, [
            blocked,
            numberArg(args, "from_seconds"),
            numberArg(args, "to_seconds"),
            chars,
          ]),
        );
      },
    },
    {
      name: "screenshot",
      description: "A picture of what the person's tab shows now (its visible part).",
      parameters: objectOf({}),
      run: async (args, signal): Promise<EmbedToolResult> => {
        const tabId = await at(args, signal);
        const tab = await api.get(tabId);
        if (!tab.active) throw new Error("That tab is not in front, so it cannot be photographed.");
        if (blocked.includes(originOf(tab.url) ?? "")) throw new Error(OFF_LIMITS);
        // The page itself says whether it is omp app's, at whatever address it was reached by (its root marker). A page
        // extensions cannot enter (Firefox's own) is not the app's, and is photographed.
        try {
          await api.run(tabId, refuseApp, [blocked]);
        } catch (error) {
          if (error instanceof Error && error.message === OFF_LIMITS) throw error;
        }
        const data = await api.capture(tabId);
        return {
          content: [
            {
              type: "image",
              data: data.replace(/^data:image\/png;base64,/, ""),
              mimeType: "image/png",
            },
          ],
        };
      },
    },
    {
      name: "click",
      description:
        "Clicks an element of the page: the one a CSS selector matches, or the first visible link or button whose words are the given text.",
      parameters: objectOf({
        selector: { type: "string", description: "A CSS selector." },
        text: { type: "string", description: "The words on the link or button." },
      }),
      run: async (args, signal) =>
        leading(args, signal, (tabId, open) =>
          api.run(tabId, clickTarget, [
            blocked,
            textArg(args, "selector"),
            textArg(args, "text"),
            open,
          ]),
        ),
    },
    {
      name: "type",
      description:
        "Types text into a field of the page (the one a CSS selector matches, or the one with the focus), in place of what it held; submit sends its form.",
      parameters: objectOf(
        {
          text: { type: "string" },
          selector: { type: "string", description: "A CSS selector for the field." },
          submit: { type: "boolean", description: "Send the field's form after typing." },
        },
        ["text"],
      ),
      run: async (args, signal) => {
        const text = textArg(args, "text");
        if (text === null) throw new Error('Say "text".');
        return leading(args, signal, (tabId, open) =>
          api.run(tabId, typeInto, [
            blocked,
            textArg(args, "selector"),
            text,
            args.submit === true,
            open,
          ]),
        );
      },
    },
    {
      name: "scroll",
      description: "Scrolls the page: to the top or the bottom, by some pixels, or to an element.",
      parameters: objectOf({
        to: { type: "string", enum: ["top", "bottom"] },
        by: { type: "integer", description: "Pixels down; negative goes up." },
        selector: { type: "string", description: "A CSS selector to bring into view." },
      }),
      run: async (args, signal) => {
        const to = textArg(args, "to");
        if (to !== null && to !== "top" && to !== "bottom")
          throw new Error('"to" is top or bottom.');
        return outcome(
          await api.run(await at(args, signal), scrollPage, [
            blocked,
            to as "top" | "bottom" | null,
            numberArg(args, "by"),
            textArg(args, "selector"),
          ]),
        );
      },
    },
    {
      name: "navigate",
      description:
        "Opens a web address in the tab, in place of the page it shows, and waits for it to load.",
      parameters: objectOf({ url: { type: "string" } }, ["url"]),
      run: async (args, signal) => {
        const tabId = await at(args, signal);
        const address = awayFromApp(webAddress(requiredText(args, "url")), app);
        await scope.sites.visit(address, signal);
        await api.navigate(tabId, address);
        const tab = await loaded(api, tabId);
        // The address may have sent the browser on, to a site of its own choice.
        await scope.sites.visit(tab.url, signal);
        return `Loaded “${tab.title ?? ""}” at ${tab.url ?? ""}.`;
      },
    },
    {
      name: "open_tab",
      description:
        'Opens a web address in a new tab in the background. The new tab is this panel\'s: pass its number as "tab" to the other tools.',
      parameters: {
        type: "object",
        properties: { url: { type: "string" } },
        required: ["url"],
        additionalProperties: false,
      },
      run: async (args, signal) => {
        const beside = scope.bound;
        const address = awayFromApp(webAddress(requiredText(args, "url")), app);
        await scope.sites.visit(address, signal);
        const tab = await api.open(address, beside);
        if (tab.id === undefined) throw new Error("The tab could not be opened.");
        scope.own(tab.id);
        return `Opened tab ${tab.id} in the background at ${tab.url ?? ""}. Pass "tab": ${tab.id} to act on it.`;
      },
    },
    {
      name: "wait_for_text",
      description: "Waits until the page shows some text, for up to 30 seconds.",
      parameters: objectOf(
        {
          text: { type: "string" },
          timeout_ms: { type: "integer", minimum: 100, maximum: WAIT_MAX_MS },
        },
        ["text"],
      ),
      run: async (args, signal) => {
        const tabId = await at(args, signal);
        const text = requiredText(args, "text");
        const limit = Math.min(WAIT_MAX_MS, Math.max(100, numberArg(args, "timeout_ms") ?? 10_000));
        for (let waited = 0; ; waited += 500) {
          if (await api.run(tabId, hasText, [blocked, text])) return `The page shows “${text}”.`;
          if (waited >= limit || signal.aborted) break;
          await api.sleep(500);
        }
        const seconds = Math.max(1, Math.round(limit / 1000));
        throw new Error(
          `The page did not show “${text}” within ${seconds} ${seconds === 1 ? "second" : "seconds"}.`,
        );
      },
    },
  ];
}

/**
 * Firefox's own pages and the add-ons site keep extensions out, and the page functions refuse omp app's own pages; other
 * failures say what failed. What a page script threw comes back as Firefox cloned it: an error, or an object with a message.
 */
export function scriptFailureText(error: unknown): string {
  const said = (error as { message?: unknown } | null)?.message;
  const message = typeof said === "string" ? said : String(error);
  if (message.includes(OFF_LIMITS)) return OFF_LIMITS;
  if (/missing host permission|cannot access|not allowed|restricted/i.test(message))
    return "This browser does not let extensions into this page (its own pages and its add-ons store).";
  return `The page could not be reached: ${message}`;
}

/** The tools' browser: the browser's own APIs (Firefox's, or Chrome's under the same name in the Chrome build). */
export const firefoxTabs: TabsApi = {
  async run(tabId, func, args) {
    let results: browser.scripting.InjectionResult<unknown>[];
    try {
      results = await browser.scripting.executeScript({ target: { tabId }, func, args });
    } catch (error) {
      throw new Error(scriptFailureText(error));
    }
    const first = results[0];
    if (first === undefined) throw new Error("The page gave no answer.");
    if (first.error !== undefined) throw new Error(scriptFailureText(first.error));
    return first.result as never;
  },
  get: (tabId) => browser.tabs.get(tabId),
  capture: async (tabId) => {
    if ("captureTab" in browser.tabs) return browser.tabs.captureTab(tabId, { format: "png" });
    // Chrome and Edge take only the tab in front of its window.
    const tab = await browser.tabs.get(tabId);
    if (!tab.active)
      throw new Error(
        "Chrome can take a picture only of the tab in front: bring it to the front first.",
      );
    return browser.tabs.captureVisibleTab(tab.windowId, { format: "png" });
  },
  navigate: (tabId, url) => browser.tabs.update(tabId, { url }),
  // Beside the tab that asked, in its window: the panel's own window is the sidebar's, which need not be that one.
  open: async (url, opener) => {
    const { windowId } = await browser.tabs.get(opener);
    return browser.tabs.create({ url, active: false, openerTabId: opener, windowId });
  },
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};
