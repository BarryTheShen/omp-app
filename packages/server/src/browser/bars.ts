/**
 * The bars in the tabs of the person's own browser that chats work in: whose tab it is, what the chat does there, Take
 * over and Stop (`bar-page.js` draws it). The app has a connection of its own to the browser for them, beside the chats',
 * so nothing of a chat's goes through here; a page that refuses scripts and styles of others shows the bar too.
 */
import type { ThreadId } from "@omp-app/contracts";
import type { Logger } from "../logging";
import BAR from "./bar-page.js" with { type: "text" };
import { CdpConnection, type CdpEvent } from "./cdp";
import type { CdpCall } from "./chat-line";
import type { RelaySide } from "./relay-side";

/** The world of the bar's script in a page, and how it calls the app from there. */
const WORLD = "omp-app";
const BINDING = "ompAppBar";
/** The chat is done with what it did in the page once it called nothing for this long. */
const ACT_MS = 1_500;
/** How often a bar hears that it is still true: it goes away after 30 seconds without. */
const AGAIN_MS = 10_000;
/** What is done in a page this soon after an input of the chat is that input: the way there and back may be long. */
const CHATS_INPUT_MS = 3_000;
const WORKING = "Working in this tab";
const READING = "Reading the page";

/** What the person pressed in a bar. */
export type Press = "take" | "give" | "stop";

export interface TabBarsOptions {
  /** The relay of the browser that is linked now. */
  readonly side: () => RelaySide | null;
  readonly pressed: (chat: ThreadId, press: Press) => void;
  /** The person did something in a tab that a chat works in. */
  readonly used: (tab: string) => void;
  /** What a call waited for (`lets`) is there. */
  readonly changed: () => void;
  readonly logger?: Logger;
}

/** The chat a bar is for. */
export interface BarOf {
  readonly chat: ThreadId;
  readonly title: string;
  /** The person has taken the browser over. */
  readonly paused: boolean;
}

interface Point {
  readonly x: number;
  readonly y: number;
}

interface Bar {
  of: BarOf;
  doing: string;
  typing: boolean;
  /** The app's session in the tab; null while it is made, and while the browser is away. */
  session: string | null;
  /** The bar's world in the page that is there now. */
  world: number | null;
  /** Where it is in the page; null until the page has said. */
  box: readonly number[] | null;
  /** How far the person moved it. */
  moved: unknown;
  /** Where the chat presses on the page under it, and whether the bar knows that by now. */
  presses: (Point & { known: boolean }) | null;
  /** Runs while the chat does something in the page. */
  acting: ReturnType<typeof setTimeout> | undefined;
  inputAt: number;
}

/** What a chat does, by its call, for the person; null for what says nothing. */
function doingOf({ method, params }: CdpCall): { doing: string; typing: boolean } | null {
  const said = (doing: string, typing = false) => ({ doing, typing });
  switch (method) {
    case "Page.navigate": {
      const address = URL.parse(String(params?.url ?? ""));
      return said(address?.host ? `Opening ${address.host}` : "Opening a page");
    }
    case "Page.reload":
      return said("Loading the page again");
    case "Page.captureScreenshot":
      return said("Looking at the page");
    case "Input.insertText":
      return said("Typing", true);
    case "Input.dispatchKeyEvent":
      return said("Typing", true);
    case "Input.dispatchMouseEvent":
      if (params?.type === "mouseWheel") return said("Scrolling");
      return params?.type === "mousePressed" ? said("Clicking") : null;
    case "DOM.setFileInputFiles":
      return said("Adding a file");
    case "Runtime.evaluate":
    case "Runtime.callFunctionOn":
      return said(READING);
    default:
      return null;
  }
}

/** Where the chat's mouse or finger is with this call, if that may be on the bar. */
function onBar(box: Bar["box"], { method, params }: CdpCall): Point | null {
  if (!/^Input\.(dispatchMouse|dispatchTouch|synthesizeTap)/.test(method)) return null;
  const [touch] = Array.isArray(params?.touchPoints) ? params.touchPoints : [params];
  const at = { x: Number(touch?.x), y: Number(touch?.y) };
  const [left, top, right, bottom] = box ?? [-Infinity, -Infinity, Infinity, Infinity];
  const on = at.x >= Number(left) && at.x < Number(right) && at.y >= Number(top);
  return on && at.y < Number(bottom) ? at : null;
}
const PRESSES: ReadonlySet<unknown> = new Set(["mousePressed", "touchStart", undefined]);

export class TabBars {
  readonly #options: TabBarsOptions;
  readonly #bars = new Map<string, Bar>();
  #line: CdpConnection | null = null;
  #side: RelaySide | null = null;
  #again: ReturnType<typeof setInterval> | undefined;

  constructor(options: TabBarsOptions) {
    this.#options = options;
  }

  /**
   * A chat's call goes on in a tab: its bar says so. Called before the call itself goes, so the page lets it through the
   * bar. For a picture it returns what shows the bar again.
   */
  at(tab: string, of: BarOf, call: CdpCall): (() => void) | undefined {
    const bar = this.show(tab, of);
    if (call.method.startsWith("Input.")) bar.inputAt = Date.now();
    const begins = bar.acting === undefined;
    clearTimeout(bar.acting);
    bar.acting = setTimeout(() => this.#acted(bar), ACT_MS);
    bar.acting.unref();
    const now = doingOf(call);
    // omp reads the page before and after all it does there: that says least.
    const reads = now?.doing === READING && bar.doing !== WORKING;
    const says = now !== null && !reads && now.doing !== bar.doing;
    if (says) Object.assign(bar, now);
    if (begins || says) void this.#say(bar);
    const press = onBar(bar.box, call);
    if (press !== null) this.#expect(bar, press);
    if (call.method !== "Page.captureScreenshot") return undefined;
    void this.#tell(bar, "hide(true)");
    return () => void this.#tell(bar, "hide(false)");
  }

  /**
   * Whether a chat's call may go on in a tab: a press where the bar is must be known there before it comes, or it would
   * be the person's. `changed` tells when it is.
   */
  lets(tab: string, call: CdpCall): boolean {
    const bar = this.#bars.get(tab);
    const press = bar === undefined ? null : onBar(bar.box, call);
    if (bar === undefined || press === null || !PRESSES.has(call.params?.type)) return true;
    return this.#expect(bar, press);
  }

  /** Shows a chat's bar in a tab. */
  show(tab: string, of: BarOf): Bar {
    const there = this.#bars.get(tab);
    if (there?.of.chat === of.chat) {
      const same = there.of.title === of.title && there.of.paused === of.paused;
      there.of = of;
      if (!same) void this.#say(there);
      if (there.session === null) void this.#put(tab, there);
      return there;
    }
    if (there !== undefined) this.#end(tab, there);
    const bar: Bar = {
      of,
      doing: WORKING,
      typing: false,
      session: null,
      world: null,
      box: null,
      moved: null,
      presses: null,
      acting: undefined,
      inputAt: 0,
    };
    this.#bars.set(tab, bar);
    this.#again ??= setInterval(() => this.#sayAgain(), AGAIN_MS);
    this.#again.unref();
    void this.#put(tab, bar);
    return bar;
  }

  /** The person took the browser over from the chat, or gave it back: all its bars say so. */
  pause(chat: ThreadId, paused: boolean): void {
    for (const bar of this.#bars.values())
      if (bar.of.chat === chat) {
        bar.of = { ...bar.of, paused };
        void this.#say(bar);
      }
  }

  /** The chat works in none of its tabs now, or not in this one any more. */
  end(chat: ThreadId, only?: string): void {
    for (const [tab, bar] of this.#bars)
      if (bar.of.chat === chat && (only === undefined || only === tab)) this.#end(tab, bar);
  }

  close(): void {
    clearInterval(this.#again);
    for (const [tab, bar] of this.#bars) this.#end(tab, bar);
    this.#line?.close();
  }

  /** The app's own connection to the browser that is linked now. */
  #connection(): CdpConnection | null {
    const side = this.#options.side();
    if (side === null) return null;
    if (this.#line !== null && !this.#line.closed && side === this.#side) return this.#line;
    this.#line?.close();
    const line = CdpConnection.over((ear) => side.open("", ear));
    line.on((event) => this.#heard(event));
    line.onClose(() => {
      if (this.#line !== line) return;
      for (const bar of this.#bars.values()) this.#lost(bar);
    });
    for (const bar of this.#bars.values()) this.#lost(bar);
    this.#line = line;
    this.#side = side;
    return line;
  }

  async #put(tab: string, bar: Bar): Promise<void> {
    const line = this.#connection();
    if (line === null) return;
    try {
      const { sessionId } = await line.send<{ sessionId: string }>("Target.attachToTarget", {
        targetId: `PAGE${tab}`,
        flatten: true,
      });
      if (this.#bars.get(tab) !== bar || bar.session !== null) {
        await line.send("Target.detachFromTarget", { sessionId });
        return;
      }
      bar.session = sessionId;
      const [{ frameTree }] = await Promise.all([
        line.send<{ frameTree: { frame: { id: string } } }>("Page.getFrameTree", {}, sessionId),
        line.send("Page.enable", {}, sessionId),
      ]);
      await this.#draw(bar, frameTree.frame.id);
    } catch (error) {
      // The tab is gone, or Chrome lets nobody into its page: the chat's own calls say so to the chat.
      this.#options.logger?.info("browser_bars.not_shown", { error: String(error).slice(0, 200) });
    }
  }

  /**
   * Puts the bar into the document that is in the tab now, in a world of its own there. The world is made first and then
   * given the way to call the app: Chrome does both without `Runtime.enable`, which omp avoids because sites notice it.
   */
  async #draw(bar: Bar, frameId: string): Promise<void> {
    const line = this.#line;
    const session = bar.session ?? undefined;
    if (line === null || session === undefined) return;
    bar.world = null;
    const { executionContextId } = await line.send<{ executionContextId: number }>(
      "Page.createIsolatedWorld",
      { frameId, worldName: WORLD },
      session,
    );
    if (bar.session !== session) return;
    bar.world = executionContextId;
    const shows = `${BAR}\nompAppBarView?.set(${this.#stateOf(bar)});`;
    await Promise.all([
      line.send("Runtime.removeBinding", { name: BINDING }, session),
      line.send("Runtime.addBinding", { name: BINDING, executionContextName: WORLD }, session),
      line.send("Runtime.evaluate", { contextId: executionContextId, expression: shows }, session),
    ]);
  }

  #heard({ method, params, sessionId }: CdpEvent): void {
    const gone = method === "Target.detachedFromTarget" ? params.sessionId : undefined;
    const found = [...this.#bars].find(
      ([, { session }]) => session !== null && session === (gone ?? sessionId),
    );
    if (found === undefined) return;
    const [tab, bar] = found;
    if (gone !== undefined) {
      this.#lost(bar);
      return;
    }
    if (method === "Page.frameNavigated") {
      const { id, parentId } = params.frame as { id: string; parentId?: string };
      // Another page is in the tab; a frame within it changes nothing.
      if (parentId === undefined) void this.#draw(bar, id).catch(() => undefined);
      return;
    }
    if (method !== "Runtime.bindingCalled" || params.name !== BINDING) return;
    const said = JSON.parse(String(params.payload)) as {
      t: "place" | "used" | Press;
      box?: number[];
      moved?: unknown;
    };
    if (said.t === "place") {
      bar.box = said.box ?? null;
      bar.moved = said.moved ?? null;
    } else if (said.t === "used") {
      if (Date.now() - bar.inputAt > CHATS_INPUT_MS) this.#options.used(tab);
    } else this.#options.pressed(bar.of.chat, said.t);
  }

  /** Tells the bar where the chat presses next; whether it knows. */
  #expect(bar: Bar, { x, y }: Point): boolean {
    if (bar.presses?.x === x && bar.presses.y === y) return bar.presses.known;
    // A bar that is not drawn yet is drawn with it.
    const presses = { x, y, known: bar.world === null };
    bar.presses = presses;
    if (presses.known) return true;
    void this.#say(bar).then(() => {
      presses.known = true;
      this.#options.changed();
    });
    return false;
  }

  #acted(bar: Bar): void {
    bar.acting = undefined;
    bar.presses = null;
    bar.doing = WORKING;
    bar.typing = false;
    void this.#say(bar);
  }

  #sayAgain(): void {
    for (const [tab, bar] of this.#bars)
      if (bar.session === null) void this.#put(tab, bar);
      else void this.#say(bar);
  }

  #say(bar: Bar): Promise<void> {
    return this.#tell(bar, `set(${this.#stateOf(bar)})`);
  }

  #stateOf({ of: { title, paused }, doing, typing, moved, presses, acting }: Bar): string {
    const acts = acting !== undefined;
    return JSON.stringify({ title, paused, doing, typing, moved, presses, acts });
  }

  /** Has the bar's script do something; what the page cannot do any more is not missed. */
  async #tell(bar: Bar, does: string): Promise<void> {
    if (bar.session === null || bar.world === null) return;
    const call = { contextId: bar.world, expression: `ompAppBarView?.${does}`, silent: true };
    await this.#line?.send("Runtime.evaluate", call, bar.session).catch(() => undefined);
  }

  /** The app's session in the tab is over: another is made with the chat's next call, or soon. */
  #lost(bar: Bar): void {
    bar.session = null;
    bar.world = null;
  }

  #end(tab: string, bar: Bar): void {
    clearTimeout(bar.acting);
    this.#bars.delete(tab);
    void this.#tell(bar, "remove()");
    if (bar.session !== null)
      void this.#line
        ?.send("Target.detachFromTarget", { sessionId: bar.session })
        .catch(() => undefined);
    if (this.#bars.size > 0) return;
    clearInterval(this.#again);
    this.#again = undefined;
  }
}
