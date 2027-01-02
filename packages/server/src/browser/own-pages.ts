/**
 * Keeps chats off the app's own pages in the person's browser, which is signed in as them: what is written there is the
 * person's own word (`authority/`). One stands in each socket between a chat and the browser's relay (`RemoteRelay`),
 * where it reads Chrome's protocol as far as it names pages. A tab at the app's address is not there for the chat, and
 * none can be opened or sent there; one that goes there, or shows the app in a panel of its page, is taken from it: its
 * sessions end and its tab is gone, as the relay itself says it of a tab that was closed. What would make the chat the
 * person without a tab of the app stays out of its hands as well: the key of their device, which the browser keeps as a
 * cookie, and a script of the chat that runs in a page before anybody knows whose page it is.
 */
import { compileFunction } from "node:vm";
import { DEVICE_COOKIE } from "@omp-app/contracts";
import { brand } from "@omp-app/contracts/brand";
import { isDeviceCookieName } from "../devices/cookie";
import { BAR_NAME } from "./bars";

interface CdpMessage {
  readonly id?: number;
  readonly method?: string;
  readonly sessionId?: string;
  readonly params?: Readonly<Record<string, unknown>>;
  readonly result?: Readonly<Record<string, unknown>>;
}

interface TargetInfo {
  readonly targetId: string;
  readonly type: string;
  readonly url: string;
}

interface FrameTree {
  readonly frame: { readonly url: string };
  readonly childFrames?: readonly FrameTree[];
}

interface Session {
  readonly targetId: string;
  readonly type: string;
  /** The session it stands in: a page's is its tab's, a frame's its page's. */
  readonly parent: string;
  /** Whether it was asked which frames the page has. */
  looked: boolean;
}

/** The calls that open an address, and those whose answer names pages or a page's session. */
const OPENING = new Set(["Page.navigate", "Target.createTarget", "OMP.navigateTab"]);
const NAMING = new Set(["Target.getTargets", "Target.attachToTarget", "Target.getTargetInfo"]);
/** What puppeteer calls on every page of the browser as it connects: a page is used from the first other call on. */
const CONNECTING = new Set(["Target.setAutoAttach", "Runtime.runIfWaitingForDebugger"]);
/** The calls that read cookies, and those that write or delete them by name. */
const READS_COOKIES = new Set([
  "Network.getCookies",
  "Network.getAllCookies",
  "Storage.getCookies",
]);
const WRITES_COOKIES = new Set([
  "Network.setCookie",
  "Network.setCookies",
  "Storage.setCookies",
  "Network.deleteCookies",
]);
/** The calls with a script that runs in each page to come, as its first one; and where the script stands. */
const SCRIPTS: Readonly<Record<string, string>> = {
  "Page.addScriptToEvaluateOnNewDocument": "source",
  "Page.addScriptToEvaluateOnLoad": "scriptSource",
  "Page.reload": "scriptToEvaluateOnLoad",
};
/** The device's key where Chrome tells the cookies of a request: in its headers, and as a cookie beside them. */
const DEVICE_KEY = new RegExp(`(${DEVICE_COOKIE}(?:-\\d+)?(?:=|","value":"))[\\w-]{43}`, "g");
/** What Chrome tells of the bar in a page (`bars.ts`), to everybody who is connected to the page. */
const OF_BARS = new Set(["Runtime.bindingCalled", "Runtime.executionContextCreated"]);
/** How a message of the relay begins: enough to pass it on, as a picture's is megabytes long. */
const HEAD = /^\{(?:"id":(-?\d+),?)?(?:"sessionId":"([^"]*)",?)?(?:"method":"([^"]*)")?/;

export const OWN_PAGES_REFUSED = `${brand.name}'s own pages, and pages with the app in a panel, are the user's alone: no chat sees, opens or drives one in their browser. Use your own tools (thread_* for Workbench) or ask the user; a page with the app in a panel is there again once they closed the panel.`;

const COOKIE_REFUSED = `This cookie is the user's sign-in to ${brand.name}. No chat sets or deletes it in their browser.`;
const SCRIPT_REFUSED = "This script could not be read: it has a syntax error.";

export interface OwnPagesOptions {
  /** The app's addresses, as a page names its own (`self.origin`). */
  readonly origins: () => readonly string[];
  readonly toChat: (data: string) => void;
  readonly toRelay: (data: string) => void;
}

/** Whether an address is of a page of the app. */
export const isOwnPage = (url: string, origins: readonly string[]): boolean =>
  origins.includes(URL.parse(url)?.origin ?? "");

const isDeviceKey = (cookie: unknown): boolean =>
  isDeviceCookieName(String((cookie as { name?: unknown } | null)?.name));

/**
 * Whether a text is one whole script, read here and not run. What closes the block it is put in would get out of it.
 * (`vm.Script` took any text in Bun 1.3, and found what is wrong with it only as it ran.)
 */
function isScript(text: string): boolean {
  try {
    compileFunction(text);
    return true;
  } catch {
    return false;
  }
}

function parsed(data: string): CdpMessage | null {
  try {
    const message: unknown = JSON.parse(data);
    return typeof message === "object" ? message : null;
  } catch {
    return null;
  }
}

export class OwnPages {
  readonly #options: OwnPagesOptions;
  /** The tabs at the app's address: the chat was not told of them, or that they are gone. */
  readonly #hidden = new Set<string>();
  /** The chat's sessions; one that stands in another comes after it. */
  readonly #sessions = new Map<string, Session>();
  /** Those it has no more. */
  readonly #ended = new Set<string>();
  /** The chat's calls under way, and those refused meanwhile, whose answers it does not get. */
  readonly #calls = new Map<number, CdpMessage>();
  readonly #refused = new Set<number>();
  /** Its own calls count down from zero, where no chat's do. */
  #ownCalls = 0;
  /** Whether the chat asked to be told of tabs. */
  #tellsTabs = false;

  constructor(options: OwnPagesOptions) {
    this.#options = options;
    // Told where each tab goes, whether the chat asks for that or not.
    this.#call({ method: "Target.setDiscoverTargets", params: { discover: true } });
  }

  /** Every message comes as text: what the chat sent in bytes is read here as the relay would read it. */
  fromChat(data: string): void {
    const message = parsed(data);
    if (message === null) {
      this.#options.toRelay(data);
      return;
    }
    const { id, method = "", sessionId = "" } = message;
    const { url, targetId } = message.params ?? {};
    const opens = OPENING.has(method) && typeof url === "string" && this.#isOwn(url);
    if (opens || this.#ended.has(sessionId) || this.#hidden.has(String(targetId))) {
      this.#refuse(message);
      return;
    }
    if (WRITES_COOKIES.has(method)) {
      const { cookies } = message.params ?? {};
      if ((Array.isArray(cookies) ? cookies : [message.params]).some(isDeviceKey)) {
        this.#refuse(message, COOKIE_REFUSED);
        return;
      }
    }
    const script = message.params?.[SCRIPTS[method] ?? ""];
    if (script !== undefined && script !== "" && !isScript(String(script))) {
      this.#refuse(message, SCRIPT_REFUSED);
      return;
    }
    if (method === "Target.setDiscoverTargets") this.#tellsTabs = true;
    if (!CONNECTING.has(method)) this.#look(sessionId);
    if (id !== undefined) this.#calls.set(id, { id, method, ...(sessionId && { sessionId }) });
    this.#options.toRelay(script ? this.#elsewhere(message, String(script)) : data);
  }

  #isOwn(url: string): boolean {
    return isOwnPage(url, this.#options.origins());
  }

  /** A call with a script for the pages to come: in the app's own, and in what those open, it does nothing. */
  #elsewhere(message: CdpMessage, script: string): string {
    const own = JSON.stringify(this.#options.origins());
    const source = `if (!${own}.includes(self.origin)) {\n${script}\n}`;
    const params = { ...message.params, [SCRIPTS[message.method ?? ""] ?? ""]: source };
    return JSON.stringify({ ...message, params });
  }

  /** The chat's calls whose answer is still to come. */
  calls(): readonly {
    readonly id: number;
    readonly method: string;
    readonly sessionId?: string;
  }[] {
    return [...this.#calls.entries()].flatMap(([id, { method = "", sessionId }]) =>
      id > 0 ? [{ id, method, ...(sessionId && { sessionId }) }] : [],
    );
  }

  /** The tab a session of the chat is in: its own, or the one its page, or its page's frame, stands in. */
  tabOf(sessionId: string): string | null {
    let tab: string | null = null;
    for (let at = this.#sessions.get(sessionId); at; at = this.#sessions.get(at.parent))
      tab = at.targetId;
    return tab;
  }

  /** Whether a session of the chat is in a frame of another site within its tab. */
  inFrame(sessionId: string): boolean {
    return this.#sessions.get(sessionId)?.type === "iframe";
  }

  fromRelay(data: string): void {
    const [, id, sessionId = "", method = ""] = HEAD.exec(data) ?? [];
    if (id !== undefined) this.#answered(Number(id), sessionId, data);
    else if (method.startsWith("Target.") || method === "Page.frameNavigated") {
      const message = parsed(data);
      if (message !== null && this.#tells(message)) this.#options.toChat(data);
    } else if (!this.#ended.has(sessionId) && !(OF_BARS.has(method) && data.includes(BAR_NAME)))
      // Chrome tells the headers of a request here, with its cookies.
      this.#options.toChat(method.endsWith("ExtraInfo") ? data.replace(DEVICE_KEY, "$1") : data);
  }

  #answered(id: number, session: string, data: string): void {
    const call = this.#calls.get(id);
    this.#calls.delete(id);
    if (id < 0) {
      const tree = parsed(data)?.result?.frameTree as FrameTree | undefined;
      if (tree === undefined) return;
      if (this.#isOwn(tree.frame.url)) this.#takeAway(this.#tabOf(session), true);
      else if (this.#shows(tree)) this.#takeAway(this.#tabOf(session), false);
      return;
    }
    if (this.#refused.delete(id)) return;
    if (READS_COOKIES.has(call?.method ?? "")) {
      const message = parsed(data) ?? {};
      const { cookies } = message.result ?? {};
      const others = Array.isArray(cookies) ? cookies.filter((each) => !isDeviceKey(each)) : [];
      this.#options.toChat(
        others.length === (cookies as unknown[] | undefined)?.length
          ? data
          : JSON.stringify({ ...message, ...(cookies ? { result: { cookies: others } } : {}) }),
      );
      return;
    }
    if (!NAMING.has(call?.method ?? "")) {
      this.#options.toChat(data);
      return;
    }
    const message = parsed(data) ?? {};
    const { targetInfos, targetInfo, sessionId } = message.result ?? {};
    if (Array.isArray(targetInfos)) {
      const others = targetInfos.filter(({ url }: TargetInfo) => !this.#isOwn(url));
      this.#options.toChat(
        JSON.stringify({ ...message, result: { ...message.result, targetInfos: others } }),
      );
    } else if (
      this.#ended.has(String(sessionId)) ||
      this.#isOwn((targetInfo as TargetInfo | undefined)?.url ?? "")
    )
      this.#refuse(message);
    else this.#options.toChat(data);
  }

  /** The chat begins to use a page: whether it has the app in a panel, now or later. */
  #look(sessionId: string): void {
    const session = this.#sessions.get(sessionId);
    if (session === undefined || session.looked || session.type === "tab") return;
    session.looked = true;
    this.#call({ method: "Page.enable", sessionId });
    this.#call({ method: "Page.getFrameTree", sessionId });
  }

  #shows({ frame, childFrames = [] }: FrameTree): boolean {
    return this.#isOwn(frame.url) || childFrames.some((child) => this.#shows(child));
  }

  /** Takes in what the relay tells of tabs and pages; whether the chat is told it as well. */
  #tells({ method, params = {}, sessionId: parent = "" }: CdpMessage): boolean {
    const { targetId, type, url } = (params.targetInfo ?? {
      targetId: String(params.targetId),
      type: "",
      url: "",
    }) as TargetInfo;
    const session = String(params.sessionId);
    const own = this.#isOwn(url);
    switch (method) {
      case "Target.targetCreated":
        if (own) this.#hidden.add(targetId);
        else this.#hidden.delete(targetId);
        return this.#tellsTabs && !own;
      case "Target.targetInfoChanged":
        if (own) {
          if (!this.#hidden.has(targetId)) this.#takeAway(new Set([targetId]), true);
          return false;
        }
        if (!this.#hidden.delete(targetId)) return this.#tellsTabs;
        // It went on to a page that the chat may see.
        this.#tellOfTab("Target.targetCreated", params);
        return false;
      case "Target.targetDestroyed":
        return !this.#hidden.delete(targetId) && this.#tellsTabs;
      case "Target.attachedToTarget":
        if (own && type === "iframe") this.#takeAway(this.#tabOf(parent), false);
        else if (own) this.#hidden.add(targetId);
        if (own || this.#ended.has(parent)) {
          this.#end(session);
          return false;
        }
        this.#sessions.set(session, { targetId, type, parent, looked: false });
        return true;
      case "Target.detachedFromTarget":
        this.#sessions.delete(session);
        return !this.#ended.has(session);
      case "Page.frameNavigated": {
        const { url: to = "", parentId } = (params.frame ?? {}) as {
          url?: string;
          parentId?: string;
        };
        if (this.#isOwn(to)) this.#takeAway(this.#tabOf(parent), parentId === undefined);
        return !this.#ended.has(parent);
      }
      default:
        return !this.#ended.has(parent);
    }
  }

  /** What a session is of and stands in: a frame, its page, its tab. */
  #tabOf(sessionId: string): Set<string> {
    const targets = new Set<string>();
    for (let at = this.#sessions.get(sessionId); at; at = this.#sessions.get(at.parent))
      targets.add(at.targetId);
    return targets;
  }

  /** A tab the chat knew shows the app: the chat's calls to it are refused, and it is told the tab is gone. */
  #takeAway(targets: ReadonlySet<string>, atOwnAddress: boolean): void {
    const gone = new Set<string>();
    for (const [session, { targetId, parent }] of this.#sessions)
      if (targets.has(targetId) || gone.has(parent)) gone.add(session);
    for (const [id, call] of this.#calls) {
      if (!gone.has(call.sessionId ?? "")) continue;
      this.#calls.delete(id);
      this.#refused.add(id);
      this.#refuse(call);
    }
    // What stands in another first.
    for (const session of [...gone].reverse()) {
      const { targetId, parent } = this.#sessions.get(session) ?? { targetId: "", parent: "" };
      this.#sessions.delete(session);
      this.#end(session);
      this.#tell("Target.detachedFromTarget", { sessionId: session, targetId }, parent);
    }
    for (const targetId of targets) {
      if (atOwnAddress) this.#hidden.add(targetId);
      this.#tellOfTab("Target.targetDestroyed", { targetId });
    }
  }

  #end(sessionId: string): void {
    this.#ended.add(sessionId);
    // A frame waits for whoever was told of it before it loads.
    this.#call({ method: "Runtime.runIfWaitingForDebugger", sessionId });
    this.#call({ method: "Target.detachFromTarget", params: { sessionId } });
  }

  #call(call: CdpMessage): void {
    this.#ownCalls -= 1;
    this.#options.toRelay(JSON.stringify({ id: this.#ownCalls, ...call }));
  }

  #tellOfTab(method: string, params: Readonly<Record<string, unknown>>): void {
    if (this.#tellsTabs) this.#tell(method, params);
  }

  #tell(method: string, params: Readonly<Record<string, unknown>>, sessionId = ""): void {
    this.#options.toChat(JSON.stringify({ ...(sessionId && { sessionId }), method, params }));
  }

  #refuse({ id, sessionId }: CdpMessage, why = OWN_PAGES_REFUSED): void {
    const error = { code: -32000, message: why };
    this.#options.toChat(JSON.stringify({ id, sessionId, error }));
  }
}
