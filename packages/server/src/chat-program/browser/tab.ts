/**
 * One tab of a browser, worked in as a person would: a thing is brought into view, waited for until it stands still with
 * nothing over it, and pressed or typed in by the browser's own mouse and keyboard. All by Chrome's protocol, with no part
 * in any other tab: the tab is not brought to the front, and is told that it is looked at, as a page behind another draws
 * nothing and takes no input.
 */
import { setTimeout as pause } from "node:timers/promises";
import type { CdpConnection, CdpEvent } from "../../browser/cdp";
import { type Key, keyNamed, letterKey } from "./keys";
import { outlineOf, type PageDocument, type Thing } from "./outline";
import {
  BEGINS,
  byWords,
  IS_ON,
  PICK,
  POINTED,
  PRESSED,
  REACH,
  READY,
  SEEN,
  SET,
  settled,
  TAKE,
} from "./page-side";

/** What of the page has a process of its own: the page itself, or a document of another site framed in it. */
interface Part {
  readonly session: string;
  readonly mark: string;
  /** The frame it is, and the part that frame is in; null: the page itself. */
  readonly framed: { readonly frame: string; readonly in: Part } | null;
}

/** An element of the page. */
interface Found {
  readonly part: Part;
  readonly object: string;
  /** As it was asked for. */
  readonly named: string;
}

interface Point {
  readonly x: number;
  readonly y: number;
}

/** What `REACH` answers. */
type Reached =
  | (Point & { readonly whole: boolean })
  | { readonly why: string }
  | { readonly chosen: true };

/** A question of the page's that stops it until it is answered. */
interface Question {
  readonly kind: string;
  readonly words: string;
}

export interface PageFile {
  readonly name: string;
  readonly type: string;
  /** In base64. */
  readonly data: string;
}

interface FrameTree {
  readonly frame: { readonly id: string };
  readonly childFrames?: readonly FrameTree[];
}

/**
 * One call may take so long; a page that computes answers none. More than the door to the person's own browser holds one
 * (`HOLD_MS` in `browser/chat-line.ts`): the chat is to read why it waited in vain.
 */
export const CALL_MS = 30_000;
/** How long a thing is waited for that is out of view, moves, or has something over it. */
const REACH_MS = 3_000;
/** Between two looks at the page. */
const LOOK_MS = 100;
/** Words up to this long are typed letter by letter, as a page may listen to each key. */
const LETTERS = 200;
/** What of the page's elements is held is named so, to be let go of again: one that is held stays in the page's memory. */
const HELD = "at-work";

/** Thrown out of whatever waits for the page, once it asks something. */
export class PageAsks extends Error {}

export class Tab {
  readonly target: string;
  /** It was the person's own: it stays when this is done with it. */
  readonly theirs: boolean;
  #line: CdpConnection | null = null;
  #page: Part | null = null;
  readonly #framed = new Map<string, Part>();
  #marks = 0;
  /** Its own frame, by which what is told of the page is known from what is told of a frame in it. */
  #frame = "";
  /** It is on its way to another page, which is not there yet. */
  #leaves = false;
  #question: Question | null = null;
  #asks = Promise.withResolvers<never>();
  #work: Promise<unknown> = Promise.resolve();
  /** A piece of work is being done in it. */
  #worked = false;
  /** Where the browser saves what a page gives it, in words. */
  #saves = "";
  /** What the page did by itself meanwhile, in words, that nobody has been told yet. */
  #told: string[] = [];

  constructor(target: string, theirs: boolean) {
    this.target = target;
    this.theirs = theirs;
    this.#asks.promise.catch(() => undefined);
  }

  /** Does one piece of work after another: two calls of the agent's at once would press into each other. */
  inTurn<Result>(work: () => Promise<Result>): Promise<Result> {
    const done = this.#work.then(() => {
      this.#take(true);
      return work();
    });
    this.#work = done
      .catch(() => undefined)
      .then(() => {
        this.#take(false);
        this.#letGo();
      });
    return done;
  }

  /** Begins to work in it over this line, if it does not already. `saves`: where its browser saves files, in words. */
  async on(line: CdpConnection, saves: string): Promise<void> {
    if (this.#line === line && this.#page !== null) return;
    this.#saves = saves;
    this.#framed.clear();
    this.#marks = 0;
    this.#leaves = false;
    this.#answered();
    this.#line = line;
    const { sessionId } = await line.send<{ sessionId: string }>("Target.attachToTarget", {
      targetId: this.target,
      flatten: true,
    });
    const page: Part = { session: sessionId, mark: "", framed: null };
    this.#page = page;
    const stop = line.on((event) => {
      if (this.#page !== page) stop();
      else this.#hear(event, page);
    });
    const [, { frameTree }] = await Promise.all([
      this.#send("Page.enable", {}, page),
      this.#send<{ frameTree: FrameTree }>("Page.getFrameTree", {}, page),
      // A page behind another draws nothing and takes no input, unless it is told that it is looked at.
      this.#send("Emulation.setFocusEmulationEnabled", { enabled: true }, page),
      this.#framesOf(page),
      // The person's relay shows that this tab is worked in; a browser without one knows no such call.
      this.theirs && this.#send("OMP.claimTarget", {}, page).catch(() => undefined),
    ]).catch((error: unknown) => {
      // Half taken on: the next call does it anew.
      if (this.#page === page) this.#page = null;
      throw error;
    });
    this.#frame = frameTree.frame.id;
  }

  /**
   * While a piece of work is done in it, a page that would have the person choose files in a window of their system's is
   * kept from it, and that is told instead.
   */
  #take(enabled: boolean): void {
    this.#worked = enabled;
    if (this.#page === null) return;
    void this.#send("Page.setInterceptFileChooserDialog", { enabled }, this.#page).catch(
      () => undefined,
    );
  }

  /** Lets go of it; one of the person's own stays as it is. */
  async off(line: CdpConnection): Promise<void> {
    const page = this.#page;
    if (line.closed) return;
    if (!this.theirs) await line.send("Target.closeTarget", { targetId: this.target });
    else if (page !== null) {
      await this.#send("Emulation.setFocusEmulationEnabled", { enabled: false }, page);
      await line.send("Target.detachFromTarget", { sessionId: page.session });
    }
    this.#page = null;
  }

  get question(): Question | null {
    return this.#question;
  }

  /** What the page did by itself since this was last asked, in words. */
  told(): readonly string[] {
    return this.#told.splice(0);
  }

  async answer(yes: boolean, text?: string): Promise<void> {
    if (this.#question === null) throw new Error("The page asks nothing just now.");
    await this.#send(
      "Page.handleJavaScriptDialog",
      { accept: yes, ...(text === undefined ? {} : { promptText: text }) },
      this.#there(),
    );
    this.#answered();
  }

  async go(where: string): Promise<void> {
    const page = this.#there();
    if (where === "reload") return void (await this.#send("Page.reload", {}, page));
    if (where === "back" || where === "forward") {
      const { currentIndex, entries } = await this.#send<{
        currentIndex: number;
        entries: readonly { readonly id: number }[];
      }>("Page.getNavigationHistory", {}, page);
      const entry = entries[currentIndex + (where === "back" ? -1 : 1)];
      if (entry === undefined) throw new Error(`There is no page to go ${where} to.`);
      return void (await this.#send("Page.navigateToHistoryEntry", { entryId: entry.id }, page));
    }
    const { errorText, isDownload } = await this.#send<{
      errorText?: string;
      isDownload?: boolean;
    }>("Page.navigate", { url: where }, page);
    if (errorText !== undefined && !isDownload)
      throw new Error(`The page did not open: ${errorText}`);
  }

  /** Waits until the page stands still, at most this long; the one it leads to, where it is on its way to one. */
  async settle(most: number, signal?: AbortSignal): Promise<void> {
    const until = Date.now() + most;
    while (this.#question === null) {
      const left = until - Date.now();
      if (left <= 0) return;
      // Between one page and the next there is none to ask.
      const stands = await this.#value(settled(left), left + CALL_MS).then(
        () => true,
        () => false,
      );
      if (stands && !this.#leaves) return;
      await pause(LOOK_MS, undefined, { signal });
    }
  }

  /** The page's name and address. */
  async named(): Promise<{ readonly title: string; readonly url: string }> {
    const { targetInfo } = await this.#over().send<{
      targetInfo: { readonly title: string; readonly url: string };
    }>("Target.getTargetInfo", { targetId: this.target });
    return targetInfo;
  }

  /** The page's lines, or those of one thing in it. */
  async outline(of?: string): Promise<string[]> {
    const page = this.#there();
    if (of === undefined) return outlineOf(await this.#document(page));
    const { part, object } = await this.#find(of);
    const [{ node }, documents] = await Promise.all([
      this.#send<{ node: { readonly backendNodeId: number } }>(
        "DOM.describeNode",
        { objectId: object },
        part,
      ),
      this.#documents(part),
    ]);
    for (const each of documents) {
      const lines = outlineOf(each, node.backendNodeId);
      if (lines.length > 0) return lines;
    }
    return [];
  }

  /** The words on the page, or in one thing of it. */
  async words(of?: string): Promise<string> {
    if (of === undefined) return this.#value<string>("document.body?.innerText ?? ''");
    return this.#on<string>(await this.#find(of), "function () { return this.innerText; }");
  }

  /** What is in view of it, as a JPEG in base64. */
  async picture(): Promise<string> {
    const page = this.#there();
    // A page behind another that stands still draws nothing more, and the picture would wait for it to.
    const small = { format: "jpeg", quality: 1, maxWidth: 16, maxHeight: 16 };
    const [{ data }] = await Promise.all([
      this.#send<{ data: string }>("Page.captureScreenshot", { format: "jpeg", quality: 75 }, page),
      this.#send("Page.startScreencast", small, page),
    ]);
    void this.#send("Page.stopScreencast", {}, page).catch(() => undefined);
    return data;
  }

  /** What these lines of JavaScript, the body of an async function, give back in the page. */
  async script(code: string, most: number): Promise<unknown> {
    return this.#value(`(async () => {\n${code}\n})()`, most);
  }

  /** Presses a thing once or more; no time: the pointer is only brought there. */
  async press(what: string, times = 1): Promise<void> {
    const found = await this.#find(what);
    const [, reached, { cssVisualViewport }] = await Promise.all([
      // With what frames it. Sent before the rest, and done before it.
      this.#send("DOM.scrollIntoViewIfNeeded", { objectId: found.object }, found.part).catch(
        () => undefined,
      ),
      this.#on<Reached>(found, REACH, REACH_MS),
      this.#send<{ cssVisualViewport?: { readonly zoom?: number } }>(
        "Page.getLayoutMetrics",
        {},
        this.#there(),
      ),
    ]);
    if ("chosen" in reached) return;
    if ("why" in reached) throw new Error(`${what} ${reached.why}.`);
    const zoom = cssVisualViewport?.zoom ?? 1;
    const at =
      reached.whole && found.part.framed === null && zoom === 1
        ? reached
        : await this.#pointed(found, reached, zoom);
    const presses = Array.from({ length: times }, (_, nth) =>
      ["mousePressed", "mouseReleased"].map((type) =>
        this.#mouse(type, at, { button: "left", clickCount: nth + 1 }),
      ),
    );
    await Promise.all([this.#mouse("mouseMoved", at), ...presses.flat()]);
  }

  /** Puts words into a field, in the place of what it holds. */
  async type(what: string, words: string): Promise<void> {
    const found = await this.#find(what);
    const how = await this.#on<string>(found, READY);
    if (how === "none") throw new Error(`${what} is no field to type in.`);
    if (how === "locked")
      throw new Error(`${what} takes no words now: it is disabled or read-only.`);
    if (how === "set") {
      const value = await this.#on<string>(found, SET, words);
      if (value !== words)
        throw new Error(
          `${what} did not take ${JSON.stringify(words)}: it has ${value || "none"}.`,
        );
      return;
    }
    if (words === "") await this.key("Backspace");
    else if (words.length > LETTERS || /[\n\r]/.test(words))
      await this.#send("Input.insertText", { text: words }, this.#there());
    else await this.#keys([...words].map((letter) => letterKey(letter)));
  }

  /** Presses a key, in this thing or where the page has its focus. */
  async key(name: string, what?: string): Promise<void> {
    const key = keyNamed(name);
    if (key === undefined)
      throw new Error(`There is no key ${name}: say it as in "Enter", "ArrowDown" or "Control+a".`);
    if (what !== undefined) {
      const { part, object } = await this.#find(what);
      await this.#send("DOM.focus", { objectId: object }, part);
    }
    await this.#keys([key]);
  }

  /** Chooses in a list, by the options' words. */
  async pick(what: string, options: readonly string[]): Promise<void> {
    const answer = await this.#on<
      | { readonly picked: readonly string[] }
      | { readonly missing: readonly string[]; readonly options: readonly string[] }
      | null
    >(await this.#find(what), PICK, options);
    if (answer === null)
      throw new Error(`${what} is no list of the browser's own: click it, then the option.`);
    if ("picked" in answer) return;
    throw new Error(
      `${what} has no ${answer.missing.join(", ")}. It has: ${answer.options.slice(0, 60).join(", ")}.`,
    );
  }

  /** Sets a box or a switch. */
  async set(what: string, on: boolean): Promise<void> {
    const found = await this.#find(what);
    if ((await this.#on<boolean>(found, IS_ON)) === on) return;
    await this.press(what);
    const until = Date.now() + REACH_MS;
    while ((await this.#on<boolean>(found, IS_ON)) !== on) {
      if (Date.now() > until) throw new Error(`${what} did not turn ${on ? "on" : "off"}.`);
      await pause(LOOK_MS);
    }
  }

  /** Waits until a thing is to be seen, or is no more. */
  async wait(what: string, there: boolean, most: number, signal?: AbortSignal): Promise<void> {
    const until = Date.now() + most;
    const seen = async (): Promise<boolean> => {
      try {
        return await this.#on<boolean>(await this.#find(what), SEEN);
      } catch (error) {
        if (error instanceof PageAsks) throw error;
        return false;
      }
    };
    while ((await seen()) !== there) {
      if (Date.now() > until)
        throw new Error(
          `${what} ${there ? "did not come" : "was still there"} within ${Math.round(most / 1000)} s.`,
        );
      await pause(LOOK_MS, undefined, { signal });
    }
  }

  async scroll(where: string): Promise<void> {
    if (where !== "up" && where !== "down") {
      const { part, object } = await this.#find(where);
      await this.#send("DOM.scrollIntoViewIfNeeded", { objectId: object }, part);
      return;
    }
    const [width, height] = await this.#value<[number, number]>("[innerWidth, innerHeight]");
    const middle = { x: width / 2, y: height / 2 };
    const deltaY = Math.round(height * 0.8) * (where === "down" ? 1 : -1);
    await this.#mouse("mouseWheel", middle, { deltaX: 0, deltaY });
  }

  async give(what: string, files: readonly PageFile[]): Promise<void> {
    await this.#on(await this.#find(what), TAKE, files);
  }

  #hear({ method, params, sessionId }: CdpEvent, page: Part): void {
    if (method === "Target.attachedToTarget") {
      const parent = sessionId === page.session ? page : this.#framed.get(sessionId ?? "");
      const { targetInfo, sessionId: session } = params as {
        targetInfo: { targetId: string; type: string };
        sessionId: string;
      };
      if (parent === undefined || targetInfo.type !== "iframe") return;
      const part = {
        session,
        mark: `f${++this.#marks}`,
        framed: { frame: targetInfo.targetId, in: parent },
      };
      this.#framed.set(session, part);
      void this.#framesOf(part).catch(() => undefined);
    } else if (method === "Target.detachedFromTarget") {
      if (params.sessionId === page.session) this.#page = null;
      else this.#framed.delete(String(params.sessionId));
    } else if (method === "Page.javascriptDialogOpening" && sessionId === page.session) {
      const kind = String(params.type);
      const words =
        kind === "beforeunload"
          ? "Leave this page? What was typed in it may be lost."
          : String(params.message);
      // What comes up in the person's own tab while nothing is done in it here is theirs to answer.
      if (kind === "confirm" || kind === "prompt" || (this.theirs && !this.#worked)) {
        this.#question = { kind, words };
        this.#asks.reject(new PageAsks());
        return;
      }
      // An alert, or a page that would rather not be left: nobody is asked anything.
      if (kind === "alert") this.#told.push(`The page said in a box: ${JSON.stringify(words)}`);
      void this.#send("Page.handleJavaScriptDialog", { accept: true }, page).catch(() => undefined);
    } else if (sessionId !== page.session) return;
    else if (method === "Page.javascriptDialogClosed") this.#answered();
    else if (method === "Page.fileChooserOpened") {
      const { mark } =
        [...this.#framed.values()].find(({ framed }) => framed?.frame === params.frameId) ?? page;
      this.#told.push(
        params.backendNodeId === undefined
          ? "The page would have the user choose files by themselves: it was not done."
          : `The page wants files: a step "upload" on ${mark}e${params.backendNodeId} gives them.`,
      );
    } else if (method === "Page.downloadWillBegin")
      this.#told.push(
        `The browser saves ${JSON.stringify(params.suggestedFilename)} in ${this.#saves}.`,
      );
    else if (method === "Page.frameNavigated") {
      const { frame } = params as { frame: { id: string; parentId?: string } };
      if (frame.parentId !== undefined) return;
      this.#frame = frame.id;
      this.#leaves = false;
    } else if (params.frameId !== this.#frame) return;
    else if (method === "Page.frameStartedLoading") this.#leaves = true;
    else if (method === "Page.frameStoppedLoading") this.#leaves = false;
  }

  #answered(): void {
    if (this.#question === null) return;
    this.#question = null;
    this.#asks = Promise.withResolvers<never>();
    this.#asks.promise.catch(() => undefined);
  }

  #over(): CdpConnection {
    if (this.#line === null || this.#page === null) throw new Error("This tab is closed.");
    return this.#line;
  }

  #there(): Part {
    this.#over();
    return this.#page as Part;
  }

  /** Has the documents of other sites in this one told of. */
  #framesOf(part: Part): Promise<unknown> {
    const watched = { autoAttach: true, waitForDebuggerOnStart: false, flatten: true };
    return this.#send("Target.setAutoAttach", watched, part);
  }

  async #send<Answer = unknown>(
    method: string,
    params: Record<string, unknown>,
    part: Part,
    most = CALL_MS,
  ): Promise<Answer> {
    const { promise: late, reject } = Promise.withResolvers<never>();
    const timer = setTimeout(
      () => reject(new Error("The page does not answer: it is busy, or stopped.")),
      most,
    );
    try {
      const asked = this.#over().send<Answer>(method, params, part.session);
      // A page that asks something stands still until it is answered, and so does what was asked of it.
      const asks = method === "Page.handleJavaScriptDialog" ? [] : [this.#asks.promise];
      return await Promise.race([asked, late, ...asks]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** What an expression in the page comes to. */
  async #value<Value>(expression: string, most?: number): Promise<Value> {
    return resultOf<Value>(
      await this.#send(
        "Runtime.evaluate",
        { expression, awaitPromise: true, returnByValue: true, userGesture: true },
        this.#there(),
        most,
      ),
    );
  }

  /** What a function gives back, called on an element. */
  async #on<Value>({ part, object }: Found, source: string, ...given: unknown[]): Promise<Value> {
    return resultOf<Value>(
      await this.#send(
        "Runtime.callFunctionOn",
        {
          functionDeclaration: source,
          objectId: object,
          arguments: given.map((value) => ({ value })),
          returnByValue: true,
          awaitPromise: true,
          userGesture: true,
        },
        part,
      ),
    );
  }

  /** An element by its mark, by words on it (`text=…`), or by a CSS selector. */
  async #find(named: string): Promise<Found> {
    const page = this.#there();
    const [, mark, number] = /^(f\d+)?e(\d+)$/.exec(named) ?? [];
    if (number !== undefined) {
      const part = [page, ...this.#framed.values()].find((each) => each.mark === (mark ?? ""));
      const answer =
        part &&
        (await this.#send<{ object: { readonly objectId: string } }>(
          "DOM.resolveNode",
          { backendNodeId: Number(number), objectGroup: HELD },
          part,
        ).catch((error: unknown) => {
          if (error instanceof PageAsks) throw error;
          return undefined;
        }));
      if (part === undefined || answer === undefined)
        throw new Error(`${named} is not on the page any more: look at it again.`);
      return { part, object: answer.object.objectId, named };
    }
    const words = named.startsWith("text=") ? named.slice(5) : undefined;
    const { result, exceptionDetails } = await this.#send<Evaluated>(
      "Runtime.evaluate",
      {
        expression:
          words === undefined ? `document.querySelector(${JSON.stringify(named)})` : byWords(words),
        objectGroup: HELD,
      },
      page,
    );
    if (exceptionDetails !== undefined)
      throw new Error(
        `${named} is no mark (e12), no words (text=Sign in) and no CSS selector the page takes.`,
      );
    if (result.objectId === undefined)
      throw new Error(
        words === undefined
          ? `Nothing on the page fits ${named}.`
          : `Nothing on the page says ${JSON.stringify(words)}.`,
      );
    return { part: page, object: result.objectId, named };
  }

  /**
   * Brings the pointer onto an element whose own measure is not the page's: in a frame, or in a page the person has
   * enlarged. Where it is then; the page itself says whether the pointer is on it, before anything is pressed there.
   */
  async #pointed(found: Found, { x, y }: Point, zoom: number): Promise<Point> {
    const { part } = found;
    const { result } = await this.#send<Evaluated>(
      "Runtime.callFunctionOn",
      { functionDeclaration: PRESSED, objectId: found.object, objectGroup: HELD },
      part,
    );
    const objectId = result.objectId ?? found.object;
    const [inFrame, { quads }, outer] = await Promise.all([
      this.#on<Point>({ ...found, object: objectId }, BEGINS),
      this.#send<{ quads: readonly (readonly number[])[] }>(
        "DOM.getContentQuads",
        { objectId },
        part,
      ),
      this.#beginsAt(part),
    ]);
    const corners = quads.flat();
    const least = (first: 0 | 1) => Math.min(...corners.filter((_, nth) => nth % 2 === first));
    const at = { x: outer.x + least(0) + x - inFrame.x, y: outer.y + least(1) + y - inFrame.y };
    // By the screen's measure in some versions of the browser, by the page's in others.
    for (const by of new Set([1, zoom])) {
      const point = { x: at.x * by, y: at.y * by };
      await this.#mouse("mouseMoved", point);
      if (await this.#on<boolean>(found, POINTED)) return point;
    }
    throw new Error(`The pointer does not get onto ${found.named}.`);
  }

  /** Where a part's own measure begins in the page's. */
  async #beginsAt({ framed }: Part): Promise<Point> {
    if (framed === null) return { x: 0, y: 0 };
    const { backendNodeId } = await this.#send<{ backendNodeId: number }>(
      "DOM.getFrameOwner",
      { frameId: framed.frame },
      framed.in,
    );
    const { model } = await this.#send<{ model: { readonly content: readonly number[] } }>(
      "DOM.getBoxModel",
      { backendNodeId },
      framed.in,
    );
    const outer = await this.#beginsAt(framed.in);
    return { x: outer.x + (model.content[0] ?? 0), y: outer.y + (model.content[1] ?? 0) };
  }

  /** Lets go of the elements that were found. It is not waited for: what is asked next comes after it. */
  #letGo(): void {
    if (this.#page === null) return;
    for (const part of [this.#page, ...this.#framed.values()])
      void this.#send("Runtime.releaseObjectGroup", { objectGroup: HELD }, part).catch(
        () => undefined,
      );
  }

  #mouse(type: string, { x, y }: Point, more: Record<string, unknown> = {}): Promise<unknown> {
    return this.#send("Input.dispatchMouseEvent", { type, x, y, ...more }, this.#there());
  }

  /** Presses keys, one after another: they are sent at once, and come in that order. */
  async #keys(keys: readonly Key[]): Promise<void> {
    const page = this.#there();
    const send = (event: object) => this.#send("Input.dispatchKeyEvent", { ...event }, page);
    await Promise.all(
      keys.flatMap(({ text, ...key }) => [
        send(
          text === undefined ? { type: "rawKeyDown", ...key } : { type: "keyDown", text, ...key },
        ),
        send({ type: "keyUp", ...key }),
      ]),
    );
  }

  /** The documents of a part, its own first: those framed in one another of the same process. */
  async #documents(part: Part): Promise<readonly PageDocument[]> {
    const all: PageDocument[] = [];
    const framed = new Map<number, PageDocument>();
    /** `frameId`: a frame's; without one the part's own document. */
    const read = async (frameId?: string): Promise<PageDocument> => {
      const { nodes: things } = await this.#send<{ nodes: readonly Thing[] }>(
        "Accessibility.getFullAXTree",
        frameId === undefined ? {} : { frameId },
        part,
      );
      const document: PageDocument = { things, mark: part.mark, framed };
      all.push(document);
      return document;
    };
    const within = async ({ childFrames = [] }: FrameTree): Promise<void> => {
      await Promise.all(
        childFrames.flatMap((child) => [
          this.#frameIn(framed, child.frame.id, part, () => read(child.frame.id)),
          within(child),
        ]),
      );
    };
    const others = [...this.#framed.values()].filter((other) => other.framed?.in === part);
    await Promise.all([
      read(),
      this.#send<{ frameTree: FrameTree }>("Page.getFrameTree", {}, part).then(({ frameTree }) =>
        within(frameTree),
      ),
      ...others.map((other) =>
        this.#frameIn(framed, other.framed?.frame ?? "", part, () => this.#document(other)),
      ),
    ]);
    return all;
  }

  async #document(part: Part): Promise<PageDocument> {
    const [document] = await this.#documents(part);
    if (document === undefined) throw new Error("The page is not there.");
    return document;
  }

  /** Reads what a frame holds. One that went meanwhile is left out. */
  async #frameIn(
    into: Map<number, PageDocument>,
    frameId: string,
    part: Part,
    read: () => Promise<PageDocument>,
  ): Promise<void> {
    try {
      const { backendNodeId } = await this.#send<{ backendNodeId: number }>(
        "DOM.getFrameOwner",
        { frameId },
        part,
      );
      into.set(backendNodeId, await read());
    } catch (error) {
      if (error instanceof PageAsks) throw error;
    }
  }
}

interface Evaluated {
  readonly result: { readonly value?: unknown; readonly objectId?: string };
  readonly exceptionDetails?: {
    readonly text: string;
    readonly exception?: { readonly description?: string; readonly value?: unknown };
  };
}

function resultOf<Value>({ result, exceptionDetails: failed }: Evaluated): Value {
  if (failed !== undefined) {
    const { description, value } = failed.exception ?? {};
    throw new Error(description?.split("\n    at ")[0] ?? (String(value ?? "") || failed.text));
  }
  return result.value as Value;
}
