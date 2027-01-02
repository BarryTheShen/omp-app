/**
 * The browser a chat works with, which the server names (`app.browser`): the person's own, by the relay of its extension,
 * or the app's on this computer. The chat has tabs of its own there and works in those alone; the person's are listed, and
 * one becomes the chat's when it is asked for by name.
 */
import type { BrowserForChat } from "@omp-app/contracts/chat-host";
import { CdpConnection } from "../../browser/cdp";
import { Tab } from "./tab";

interface TargetInfo {
  readonly targetId: string;
  readonly type: string;
  readonly title: string;
  readonly url: string;
  /** The tab it was opened from; the person's relay does not say. */
  readonly openerId?: string;
}

/** A tab of the browser as it is listed, the chat's or not. */
export interface ListedTab {
  readonly name: string;
  readonly title: string;
  readonly url: string;
}

/** A tab of the chat's, ready to be worked in. */
export interface OpenedTab {
  readonly name: string;
  readonly tab: Tab;
  /** Whose browser it is in. */
  readonly whose: BrowserForChat["whose"];
}

type Line = BrowserForChat & { readonly line: CdpConnection };

/** The tabs that the person's browser shows this chat: without those other chats work in. Null where it does not say. */
async function shownAt(address: string): Promise<ReadonlySet<string> | null> {
  const answer = await fetch(`${address}/json/list`, {
    signal: AbortSignal.timeout(ANSWER_MS),
  }).catch(() => null);
  const tabs: unknown = answer?.ok ? await answer.json().catch(() => null) : null;
  return Array.isArray(tabs) ? new Set(tabs.map(({ id }: { id: string }) => id)) : null;
}

/** What those know of one another that work in the same browser: a chat and its helpers. */
interface Together {
  /** Whose each tab is that one of them works in, by its target. One that was closed stays: its end takes a moment. */
  readonly whose: Map<string, Browser>;
  /** Tabs that are being opened, and by whom: the browser lists one before its target is known here. */
  readonly opening: Map<Promise<unknown>, Browser>;
}

/** How long the browser may take to say where it is. */
const ANSWER_MS = 5_000;
/** How long the tabs may take to close at the end: a browser that went away without a word answers nothing more. */
const CLOSE_MS = 3_000;

export class Browser {
  readonly #find: (signal?: AbortSignal) => Promise<BrowserForChat>;
  readonly #together: Together;
  #line: Line | null = null;
  /** Settled once no line is being made. */
  #connecting: Promise<unknown> = Promise.resolve();
  readonly #tabs = new Map<string, Tab>();
  /** The tabs that are not the chat's, by the name they were listed under. */
  readonly #others = new Map<string, string>();
  /** Those of them that came while the chat worked in a page, by their targets: likely opened by it. */
  readonly #came = new Set<string>();
  #count = 0;
  /** The one worked in last. */
  #last: string | null = null;

  constructor(
    find: (signal?: AbortSignal) => Promise<BrowserForChat>,
    together: Together = { whose: new Map(), opening: new Map() },
  ) {
    this.#find = find;
    this.#together = together;
  }

  /** The same browser for one that works beside this one: with tabs of its own, and neither is told of the other's. */
  beside(): Browser {
    return new Browser(this.#find, this.#together);
  }

  /** Opens an empty tab in the browser chosen for chats now, behind the one the person looks at. */
  async open(signal?: AbortSignal): Promise<OpenedTab> {
    const { line } = await this.#connected(signal, true);
    if (signal?.aborted) this.#leaveUnused();
    signal?.throwIfAborted();
    const opening = line
      .send<{ targetId: string }>("Target.createTarget", { url: "about:blank", background: true })
      .then(({ targetId }) => this.#take(new Tab(targetId, false)));
    this.#together.opening.set(opening, this);
    try {
      return await this.tab(await opening, signal);
    } finally {
      this.#together.opening.delete(opening);
    }
  }

  /** Makes one of the others the chat's; the person's own stays when the chat is done with it. */
  async use(name: string, signal?: AbortSignal): Promise<OpenedTab> {
    const target = this.#others.get(name);
    if (target === undefined) throw new Error(`The user has no tab ${name} in your list.`);
    if (this.#isAnothers(target))
      throw new Error(`Another agent of this chat works in ${name} now.`);
    const own = this.#nameOf(target);
    return this.tab(own ?? this.#take(new Tab(target, !this.#came.has(target))), signal);
  }

  /** One of the others came while the chat worked in a page. Once it is used it is the chat's own, and closed with the rest. */
  came(name: string): void {
    const target = this.#others.get(name);
    if (target !== undefined) this.#came.add(target);
  }

  /** A tab of the chat's, by its name; without one the last. */
  async tab(name: string | undefined, signal?: AbortSignal): Promise<OpenedTab> {
    const asked = name ?? this.#last;
    if (asked === null) throw new Error("You have no tab: open an address first.");
    const tab = this.#tabs.get(asked);
    if (tab === undefined) throw new Error(`You have no tab ${asked}.`);
    const { line, whose, downloads } = await this.#connected(signal);
    try {
      await tab.on(line, downloads ?? "the user's own folder for downloads");
    } catch (error) {
      // The person may have the browser themselves now, or it is away: the tab is still the chat's then.
      if (await this.#stands(line, tab.target)) throw error;
      this.#forget(asked);
      const why = error instanceof Error ? ` (${error.message})` : "";
      throw new Error(`Your tab ${asked} is not there any more${why}.`);
    }
    this.#last = asked;
    return { name: asked, tab, whose };
  }

  /** Whether the browser has the tab, as far as it says. */
  #stands(line: CdpConnection, target: string): Promise<boolean> {
    return line.send<{ targetInfos: readonly TargetInfo[] }>("Target.getTargets").then(
      ({ targetInfos }) => targetInfos.some(({ targetId }) => targetId === target),
      () => true,
    );
  }

  /** Every tab of the browser: the chat's own, with what its pages opened, and the others. */
  async list(
    signal?: AbortSignal,
  ): Promise<{ readonly own: readonly ListedTab[]; readonly others: readonly ListedTab[] }> {
    const { line, whose, address } = await this.#connected(signal);
    const [{ targetInfos }, shown] = await Promise.all([
      line.send<{ targetInfos: readonly TargetInfo[] }>("Target.getTargets"),
      whose === "person" ? shownAt(address) : null,
    ]);
    await Promise.allSettled(this.#together.opening.keys());
    const own: ListedTab[] = [];
    const others: ListedTab[] = [];
    for (const { targetId, type, title, url, openerId } of targetInfos) {
      if (type !== "page" || this.#isAnothers(targetId) || this.#isAnothers(openerId)) continue;
      let name = this.#nameOf(targetId);
      if (name === undefined && openerId !== undefined && this.#nameOf(openerId) !== undefined)
        name = this.#take(new Tab(targetId, false));
      if (name !== undefined) own.push({ name, title, url });
      else if (shown?.has(targetId) !== false)
        others.push({ name: this.#listed(targetId), title, url });
    }
    this.#leaveUnused();
    return { own, others };
  }

  /** Closes a tab of the chat's; one of the person's own stays open, and is theirs again. */
  async close(name: string): Promise<void> {
    const { tab } = await this.tab(name);
    this.#forget(name);
    if (this.#line !== null) await tab.off(this.#line.line);
    this.#leaveUnused();
  }

  /** Closes what the chat opened, and leaves. */
  async end(): Promise<void> {
    const { opening } = this.#together;
    const late = Bun.sleep(CLOSE_MS);
    await Promise.race([
      Promise.allSettled([...opening].flatMap(([tab, by]) => (by === this ? [tab] : []))),
      late,
    ]);
    const tabs = [...this.#tabs.values()];
    const line = this.#line?.line;
    this.#tabs.clear();
    this.#others.clear();
    this.#last = null;
    this.#line = null;
    for (const tab of tabs) this.#giveBack(tab);
    if (line === undefined) return;
    await Promise.race([Promise.allSettled(tabs.map((tab) => tab.off(line))), late]);
    line.close();
  }

  /** One of those beside this works in it. */
  #isAnothers(target: string | undefined): boolean {
    const whose = target === undefined ? undefined : this.#together.whose.get(target);
    return whose !== undefined && whose !== this;
  }

  /** A tab of the person's own is anybody's again. */
  #giveBack({ target, theirs }: Tab): void {
    if (theirs) this.#together.whose.delete(target);
  }

  /** Holds no line to a browser in which the chat has no tab: the person's keeps from renewing itself while one is there. */
  #leaveUnused(): void {
    if (this.#tabs.size > 0) return;
    this.#line?.line.close();
    this.#line = null;
  }

  #take(tab: Tab): string {
    const name = `t${++this.#count}`;
    this.#tabs.set(name, tab);
    this.#together.whose.set(tab.target, this);
    return name;
  }

  #forget(name: string): void {
    const tab = this.#tabs.get(name);
    if (tab !== undefined) this.#giveBack(tab);
    this.#tabs.delete(name);
    if (this.#last === name) this.#last = [...this.#tabs.keys()].at(-1) ?? null;
  }

  #nameOf(target: string): string | undefined {
    for (const [name, tab] of this.#tabs) if (tab.target === target) return name;
    return undefined;
  }

  #listed(target: string): string {
    for (const [name, listed] of this.#others) if (listed === target) return name;
    const name = `u${this.#others.size + 1}`;
    this.#others.set(name, target);
    return name;
  }

  /** The line to the browser. `chosen`: to the one chosen now, though there is one to that chosen before. */
  #connected(signal?: AbortSignal, chosen = false): Promise<Line> {
    if (this.#there !== null && !chosen) return Promise.resolve(this.#there);
    // One at a time: tabs opened at once would each make a line, and all but the last would stay for good.
    const line = this.#connecting.then(() => this.#connect(signal, chosen));
    this.#connecting = line.catch(() => undefined);
    return line;
  }

  get #there(): Line | null {
    return this.#line?.line.closed === false ? this.#line : null;
  }

  async #connect(signal: AbortSignal | undefined, chosen: boolean): Promise<Line> {
    const there = this.#there;
    if (there !== null && !chosen) return there;
    const found = await this.#find(signal);
    const { address } = found;
    if (there?.address === address) return there;
    // The chat's tabs are in the one before.
    if (this.#line !== null && this.#line.address !== address) await this.end();
    const answer = await fetch(`${address}/json/version`, {
      signal: AbortSignal.timeout(ANSWER_MS),
    }).catch(() => null);
    const said = answer?.ok ? ((await answer.json()) as { webSocketDebuggerUrl?: string }) : {};
    if (said.webSocketDebuggerUrl === undefined)
      throw new Error("The browser does not answer now. Ask the user to look whether it runs.");
    this.#line = { ...found, line: await CdpConnection.open(said.webSocketDebuggerUrl) };
    return this.#line;
  }
}
