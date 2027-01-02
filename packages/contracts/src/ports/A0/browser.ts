import { z } from "zod";
import type { PortClient, PortHandlers } from "../../core/envelope";
import { definePort } from "../../core/envelope";
import { ThreadId } from "../../core/ids";

const EmptyArgs = z.object({}).strict();
const TabId = z.string().min(1).max(200);
const Coordinate = z.number().min(-100_000).max(100_000);
/** CDP's modifier bits: Alt 1, Ctrl 2, Meta 4, Shift 8. */
const Modifiers = z.number().int().min(0).max(15);

/** A page in the app's browser (a Chrome on the server's machine). */
export const BrowserTab = z.object({ id: TabId, url: z.string(), title: z.string() }).strict();
export type BrowserTab = z.infer<typeof BrowserTab>;

/** The browser chats use (omp's browser tool): their own, the app's, or the user's Edge through omp's relay. */
export const BrowserTarget = z.enum(["off", "app", "edge"]);
export type BrowserTarget = z.infer<typeof BrowserTarget>;

/** A tab of the user's browser, as omp's relay lists it. */
export const EdgeTab = z
  .object({ id: z.string(), url: z.string(), title: z.string(), active: z.boolean() })
  .strict();
export type EdgeTab = z.infer<typeof EdgeTab>;

export const BrowserStatus = z
  .object({
    /** The browser chats use, as omp's settings say. */
    target: BrowserTarget,
    /** The app's own browser: a Chrome on the server's machine, shown in the Browser panel. */
    app: z
      .object({
        /** A Chrome to run was found on the server's machine. */
        available: z.boolean(),
        running: z.boolean(),
        /** Why it is not available or did not start, in plain words; null when all is well. */
        problem: z.string().nullable(),
        tabs: z.array(BrowserTab),
        /**
         * The tab in front: the one that draws and takes input (a tab behind another does neither), and the one the
         * panel shows. Null while none is known to be there.
         */
        front: TabId.nullable(),
      })
      .strict(),
    /**
     * The user's own browser, through omp's relay run by the app while chosen: its relay extension connects to
     * 127.0.0.1:9224 on the browser's computer, where a carrier (`omp-app relay`, or the desktop app) brings the
     * connection to the app's server as a paired device.
     */
    edge: z
      .object({
        running: z.boolean(),
        /** The extension is connected: chats can drive the browser now. */
        connected: z.boolean(),
        /** The browser's name and version, as the extension says. */
        browser: z.string().nullable(),
        tabs: z.array(EdgeTab),
        problem: z.string().nullable(),
        /** A carrier is connected from the browser's computer. */
        carried: z.boolean(),
      })
      .strict(),
  })
  .strict();
export type BrowserStatus = z.infer<typeof BrowserStatus>;

/** What the viewer did in the shown page, in the page's own CSS pixels. */
export const BrowserInput = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("mouse"),
      type: z.enum(["mousePressed", "mouseReleased", "mouseMoved"]),
      x: Coordinate,
      y: Coordinate,
      button: z.enum(["none", "left", "middle", "right"]),
      clickCount: z.number().int().min(0).max(3),
      modifiers: Modifiers,
    })
    .strict(),
  z
    .object({
      kind: z.literal("wheel"),
      x: Coordinate,
      y: Coordinate,
      deltaX: Coordinate,
      deltaY: Coordinate,
      modifiers: Modifiers,
    })
    .strict(),
  z
    .object({
      kind: z.literal("key"),
      type: z.enum(["keyDown", "keyUp"]),
      key: z.string().min(1).max(40),
      code: z.string().max(40),
      /** The text a key down types, when it types one. */
      text: z.string().min(1).max(8).optional(),
      keyCode: z.number().int().min(0).max(255),
      modifiers: Modifiers,
    })
    .strict(),
  z.object({ kind: z.literal("text"), text: z.string().min(1).max(10_000) }).strict(),
]);
export type BrowserInput = z.infer<typeof BrowserInput>;

export const BrowserGo = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("url"), url: z.string().min(1).max(4_000) }).strict(),
  z.object({ kind: z.literal("back") }).strict(),
  z.object({ kind: z.literal("forward") }).strict(),
  z.object({ kind: z.literal("reload") }).strict(),
]);
export type BrowserGo = z.infer<typeof BrowserGo>;

/** One picture of the shown page: a JPEG, and the size the page was drawn at. */
export const BrowserFrame = z
  .object({ data: z.string(), width: z.number().int(), height: z.number().int() })
  .strict();
export type BrowserFrame = z.infer<typeof BrowserFrame>;

/** A chat's use of the person's own browser, which they allowed it or are asked for now. */
export const BrowserUse = z
  .object({
    chat: ThreadId,
    title: z.string(),
    /**
     * `asked`: the person has not answered yet. `works`: the chat is at work. `paused`: the person has taken the browser
     * over, and what the chat does there waits. `rests`: its turn is over. `finished`: it has rested for a while, and the
     * tabs it opened are closed but those in `tabs`, which were kept for the person. `stopped`: a chat that is always
     * allowed was stopped, and may go on once the person writes in it.
     */
    state: z.enum(["asked", "works", "paused", "rests", "finished", "stopped"]),
    /** Allowed until the person takes it back; otherwise for the chat's task. */
    always: z.boolean(),
    /** The tab it is in. */
    at: TabId.nullable(),
    /**
     * What it does there ("Typing in “Rule name”"), null while it does something else. Of one that asks: what it was
     * doing then, in its own words.
     */
    doing: z.string().nullable(),
    tabs: z.array(BrowserTab),
    /** When it finished, and how many tabs were closed then. */
    finished: z.object({ at: z.number(), closed: z.number().int() }).strict().nullable(),
  })
  .strict();
export type BrowserUse = z.infer<typeof BrowserUse>;

export const BrowserUses = z
  .object({
    /** The person's browser as they know it ("Edge on laptop"); null while none is connected. */
    where: z.string().nullable(),
    /** The browser's computer, while it stays awake for the chats that work there. */
    awake: z.string().nullable(),
    uses: z.array(BrowserUse),
  })
  .strict();
export type BrowserUses = z.infer<typeof BrowserUses>;

/**
 * What the person does about a chat in their browser: answer it (for its task, always, or no), take the browser over and
 * give it back, stop what it does there, take the permission back, and close the tabs that were kept for them.
 */
export const BrowserUseDoes = z.enum([
  "allow",
  "always",
  "deny",
  "take",
  "give",
  "stop",
  "end",
  "close",
]);
export type BrowserUseDoes = z.infer<typeof BrowserUseDoes>;

/** omp's extension for the person's own browser: its files, each in base64, and the version of the omp they are of. */
export const BrowserExtension = z
  .object({
    version: z.string(),
    files: z.array(z.object({ name: z.string(), data: z.string() }).strict()),
  })
  .strict();
export type BrowserExtension = z.infer<typeof BrowserExtension>;

/** The scope of `frame` for a small live picture of the tab a chat is in, in the person's own browser. */
export const pictureOfChat = (chat: ThreadId): string => `chat:${chat}`;

const IdArgs = z.object({ id: TabId }).strict();

/**
 * The app's own browser (Browser and relay control, B2): its state and tabs, opening and showing pages, the viewer's
 * input, and the live picture of a tab, sent to `frame` subscribers scoped by the tab's id while anyone watches. And the
 * chats in the person's own browser: what each does there, and how the person stops it.
 */
export const BrowserPort = definePort({
  name: "A0.browser",
  methods: {
    status: { args: EmptyArgs, result: BrowserStatus },
    /** Starts the app's browser if it is not running. */
    start: { args: EmptyArgs, result: BrowserStatus },
    /**
     * Which browser chats use (every folder): "app" starts the app's browser and sets omp's `browser.cdpUrl` to it;
     * "edge" runs omp's relay for the user's Edge and sets `browser.relay`, until another browser is chosen; "off" takes
     * both out. A chat running already follows once it is opened again.
     */
    setTarget: { args: z.object({ target: BrowserTarget }).strict(), result: BrowserStatus },
    open: {
      args: z.object({ url: z.string().max(4_000) }).strict(),
      result: z.object({ id: TabId }).strict(),
    },
    close: { args: IdArgs, result: z.null() },
    show: { args: IdArgs, result: z.null() },
    go: { args: z.object({ id: TabId, to: BrowserGo }).strict(), result: z.null() },
    input: { args: z.object({ id: TabId, input: BrowserInput }).strict(), result: z.null() },
    /** The size the viewer shows the tab at: the page is drawn at that size while it is watched. */
    view: {
      args: z
        .object({
          id: TabId,
          width: z.number().int().min(200).max(4_000),
          height: z.number().int().min(200).max(4_000),
        })
        .strict(),
      result: z.null(),
    },
    /** The chats that use the person's own browser. */
    uses: { args: EmptyArgs, result: BrowserUses },
    use: {
      args: z.object({ chat: ThreadId, does: BrowserUseDoes }).strict(),
      result: z.null(),
    },
    /** Brings a tab of the person's own browser to the front there. */
    showOwn: { args: IdArgs, result: z.null() },
    /**
     * The extension for the person's own browser, which the desktop app puts on the browser's computer; null when the
     * version it has there is the chats' own.
     */
    extension: {
      args: z.object({ have: z.string().nullable() }).strict(),
      result: BrowserExtension.nullable(),
    },
  },
  events: {
    /** The browser started or stopped, or its tabs changed. */
    changed: { payload: z.object({ at: z.number() }).strict() },
    /** A picture of the watched tab; subscribed with the tab's id as the scope, or `pictureOfChat`. */
    frame: { payload: BrowserFrame },
    /** What `uses` says, as it changes. */
    uses: { payload: BrowserUses },
  },
});
export type BrowserPort = typeof BrowserPort;
export type BrowserClient = PortClient<BrowserPort>;
export type BrowserHandlers<Context> = PortHandlers<BrowserPort, Context>;
