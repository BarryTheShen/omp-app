import { brand } from "@omp-app/contracts/brand";
import { appAddressOf, type HostContext, openPanel } from "@omp-app/embed";
import { keepKeyFor, keyFor, STORED, saveAppAddress, storedAppAddress } from "./address";
import { noAnswerText, whyNotShown } from "./check";
import { Follower } from "./follow";
import { watchView } from "./page";
import { pageOf, passageOf, showPassage } from "./passage";
import { Sites } from "./sites";
import { appOrigins, firefoxTabs, pageTools, type TabScope } from "./tools";

/**
 * The sidebar's panel: one for the window, open and loaded while you go from tab to tab, with one chat (the window's,
 * kept while the browser runs), signed in with this browser's key. The chat is pointed at the tab in front: each
 * message carries that tab, with the text it shows on screen (`watchView`) or why it has none, and the page tools act
 * on it (`Follower`: while a reply runs, on the tab in front when it began) and on the tabs the chat opened. Before they
 * go to another site than the one in front, the panel asks (`Sites`).
 */

const root = document.getElementById("panel") as HTMLElement;

const chatKey = (windowId: number): string => `chat:window:${windowId}`;
const ownedKey = (windowId: number): string => `owned:window:${windowId}`;
const sitesKey = (windowId: number): string => `sites:window:${windowId}`;

/**
 * Says why omp app's page has not opened (`onNoAnswer`), with Try again and Set the address, over the frame: the frame
 * keeps loading under it, hidden, and the page answering takes the note away (`onAnswer`). Without it the sidebar shows
 * the browser's own error page, which says nothing about omp app.
 */
class NoAnswerNote {
  #shown: HTMLElement | null = null;
  #answered = false;

  constructor(
    private readonly app: string,
    private readonly frame: () => HTMLIFrameElement | undefined,
  ) {}

  async show(): Promise<void> {
    const why = await whyNotShown(this.app, location.origin);
    if (this.#answered) return;
    const note = element("div", { className: "setup note", role: "alert" }, [
      element("h1", { textContent: `Could not open ${brand.name}` }),
      element("p", { textContent: noAnswerText(this.app, why) }),
      element("div", { className: "actions" }, [
        button("Try again", () => location.reload()),
        button("Set address", () => void browser.runtime.openOptionsPage()),
      ]),
    ]);
    this.#shown?.remove();
    this.#shown = note;
    root.append(note);
    const frame = this.frame();
    if (frame !== undefined) frame.style.visibility = "hidden";
  }

  /** The page answered: the note goes, the frame shows. */
  answered(): void {
    this.#answered = true;
    this.#shown?.remove();
    this.#shown = null;
    const frame = this.frame();
    if (frame !== undefined) frame.style.visibility = "";
  }
}

function button(label: string, onClick: () => void): HTMLButtonElement {
  const made = element("button", { type: "button", textContent: label });
  made.addEventListener("click", onClick);
  return made;
}

/**
 * The window this panel serves: the sidebar's own, or, for the panel's page opened as a tab of its own (the tests open
 * it so: WebDriver cannot reach the sidebar), the window `?window=` names. In the sidebar the page is no tab, so its
 * address cannot point it at another window.
 */
async function servedWindow(search: string): Promise<number | undefined> {
  const named = Number(new URLSearchParams(search).get("window"));
  const asTab = await browser.tabs.getCurrent().catch(() => undefined);
  if (Number.isInteger(named) && named > 0 && asTab !== undefined) return named;
  return (await browser.windows.getCurrent()).id;
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  properties: Partial<HTMLElementTagNameMap[K]> = {},
  children: readonly (Node | string)[] = [],
): HTMLElementTagNameMap[K] {
  const made = Object.assign(document.createElement(tag), properties);
  made.append(...children);
  return made;
}

/** The first open: where omp app is. */
function askForAddress(): void {
  const field = element("input", {
    type: "url",
    placeholder: "https://omp.example.com",
    required: true,
  });
  field.setAttribute("aria-label", `${brand.name}'s address`);
  const problem = element("p", { className: "problem", role: "alert" });
  const form = element("form", {}, [
    element("h1", { textContent: brand.name }),
    element("p", {
      textContent: `Enter the address of ${brand.name}, as in your browser.`,
    }),
    field,
    element("button", { type: "submit", textContent: "Save" }),
    problem,
  ]);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const checked = appAddressOf(field.value);
    if ("problem" in checked) {
      problem.textContent = checked.problem;
      return;
    }
    void saveAppAddress(checked.address).then(() => location.reload());
  });
  root.replaceChildren(element("div", { className: "setup" }, [form]));
  field.focus();
}

/** A tab's address as it goes with each message: no query and no fragment, where sign-in codes and tokens travel. */
function bareAddress(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.origin === "null"
      ? `${parsed.protocol}${parsed.pathname}`
      : `${parsed.origin}${parsed.pathname}`;
  } catch {
    return url.split(/[?#]/)[0] ?? "";
  }
}

/** The most of a page's text on screen a message carries (a message carries 8,000 at most; the rest is `read_page`'s). */
const VISIBLE_MAX = 6_000;

/**
 * What a tab shows on screen, as `watchView` last said (its text, and the line on a video it shows), or why it says
 * nothing: `unreadable` when the panel cannot run in the tab (the browser's own pages, its PDF viewer), with the
 * browser's words.
 */
type View = { readonly visible: string; readonly video: string } | { readonly unreadable: string };

/**
 * The context's text for a view: the video's line, then the words on screen, or what the chat can do instead, so a
 * message is never silent. Words the last message already carried go as one line (`sent`): nothing is held back, the
 * page is a read_page away, but the same screen is not pasted into every message.
 */
function viewText(view: View | undefined, sent: string | undefined): string | undefined {
  if (view === undefined) return undefined;
  if ("unreadable" in view)
    return `The panel cannot read this page (${view.unreadable}). Its screenshot tool sees what is on screen.`;
  const words =
    view.visible === ""
      ? view.video === ""
        ? "No text shows on screen here (a picture, a canvas, a PDF or a video). The screenshot tool sees it; read_page reads the whole page."
        : ""
      : view.visible === sent
        ? "Same text on screen as the last message carried; read_page reads the whole page."
        : view.visible;
  return [view.video, words].filter((part) => part !== "").join("\n");
}

/** What the tab shows, as the chat's messages carry it. */
function contextOf(
  tab: browser.tabs.Tab,
  selection: string,
  view: View | undefined,
  sent: string | undefined,
): HostContext {
  let fallback = "Untitled page";
  try {
    if (tab.url !== undefined) fallback = new URL(tab.url).hostname || fallback;
  } catch {
    // Not an address: the fallback stays.
  }
  const title = (tab.title ?? "").trim().slice(0, 300) || fallback;
  const text = viewText(view, sent);
  return {
    kind: "page",
    title,
    ...(tab.url === undefined ? {} : { uri: bareAddress(tab.url).slice(0, 2_000) }),
    ...(selection === "" ? {} : { selection: selection.slice(0, 8_000) }),
    ...(text === undefined || text === "" ? {} : { text: text.slice(0, 8_000) }),
  };
}

/** A press this soon after the question came was meant for what stood there before. */
const TOO_SOON_MS = 500;

/**
 * Asks whether the chat may go to a site, over the chat, in the panel's own page: nothing the frame below shows can press
 * it. No answer before the reply ends is a no.
 */
function askSite(site: string, signal: AbortSignal): Promise<boolean> {
  return new Promise((answer) => {
    const since = performance.now();
    const done = (yes: boolean): void => {
      question.remove();
      signal.removeEventListener("abort", ended);
      answer(yes);
    };
    const ended = (): void => done(false);
    const press = (yes: boolean) => (): void => {
      if (performance.now() - since >= TOO_SOON_MS) done(yes);
    };
    const no = button("No", press(false));
    no.className = "quiet";
    const question = element("div", { className: "site", role: "alertdialog" }, [
      element("p", {}, [
        "Allow this chat to open ",
        element("b", { textContent: site }),
        "? It can use the site with your signed-in accounts.",
      ]),
      element("div", {}, [button("Allow", press(true)), no]),
    ]);
    question.setAttribute("aria-label", `Allow this chat to open ${site}?`);
    if (signal.aborted) {
      answer(false);
      return;
    }
    signal.addEventListener("abort", ended);
    root.append(question);
  });
}

/** The window's chat, pointed at the tab in front of the window. */
async function showChat(app: string, windowId: number): Promise<void> {
  const keys = [chatKey(windowId), ownedKey(windowId), sitesKey(windowId)];
  const session = await browser.storage.session.get(keys);
  let chat = session[chatKey(windowId)];
  const openSaved = session[sitesKey(windowId)];
  const sites = new Sites(
    askSite,
    Array.isArray(openSaved)
      ? openSaved.filter((site): site is string => typeof site === "string")
      : [],
    (open) => void browser.storage.session.set({ [sitesKey(windowId)]: open }),
  );
  const ownedSaved = session[ownedKey(windowId)];
  const owned = new Set<number>(
    Array.isArray(ownedSaved)
      ? ownedSaved.filter((id): id is number => typeof id === "number")
      : [],
  );
  const follower = new Follower();
  const scope: TabScope = {
    get bound(): number {
      return follower.bound();
    },
    owned,
    sites,
    own(id) {
      owned.add(id);
      void browser.storage.session.set({ [ownedKey(windowId)]: [...owned] });
    },
  };
  /**
   * What each tab of the window has selected, by the person's own pointer or keys, and shows on screen (`watchView`),
   * and the words on screen the last message from it carried (`sentWords`).
   */
  const selections = new Map<number, string>();
  const views = new Map<number, View>();
  const sentWords = new Map<number, string>();
  let front: browser.tabs.Tab | undefined;
  const contextNow = (): HostContext | null => {
    if (front === undefined) return null;
    const id = front.id ?? -1;
    return contextOf(front, selections.get(id) ?? "", views.get(id), sentWords.get(id));
  };
  /** The screen's words the context given to the panel last carried in full, and from which tab. */
  let carried: { readonly id: number; readonly words: string } | null = null;
  /** Gives the panel the context now, noting the words it carries in full (for `sentWords` once a message goes). */
  const give = (): void => {
    const id = front?.id;
    const view = id === undefined ? undefined : views.get(id);
    carried =
      id !== undefined &&
      view !== undefined &&
      !("unreadable" in view) &&
      view.visible !== "" &&
      view.visible !== sentWords.get(id)
        ? { id, words: view.visible }
        : null;
    panel.setContext(contextNow());
  };

  [front] = await browser.tabs.query({ active: true, windowId });
  follower.front(front?.id ?? null);
  let frame: HTMLIFrameElement | undefined;
  const note = new NoAnswerNote(app, () => frame);
  const panel = openPanel({
    app,
    into: root,
    host: "zen",
    title: brand.name,
    ...(typeof chat === "string" ? { chat } : {}),
    context: contextNow(),
    tools: pageTools(scope, firefoxTabs, app),
    keys: {
      get: () => keyFor(app),
      set: (key) => keepKeyFor(app, key),
    },
    onAnswer: () => note.answered(),
    onReady: (ready) => {
      if (ready.chat !== chat) sites.forget();
      chat = ready.chat;
      void browser.storage.session.set({ [chatKey(windowId)]: ready.chat });
    },
    onTurn: (working, sent) => {
      if (!working) sites.ended();
      else if (sent) sites.wrote(front?.url);
      follower.turn(working, sent);
      // A message went with the screen's words: the next carries them again only once they change.
      if (!sent || carried === null) return;
      sentWords.set(carried.id, carried.words);
      give();
    },
    onNoAnswer: () => void note.show(),
    // A reply's reference to a passage of a web page (#149): shown in the tab already on that page, else opened.
    onReveal: async (uri) => {
      const passage = passageOf(uri);
      if (passage === null) return false;
      const onPage = (tab: browser.tabs.Tab | undefined): tab is browser.tabs.Tab =>
        tab?.id !== undefined && tab.url !== undefined && pageOf(tab.url) === passage.page;
      const tab = onPage(front)
        ? front
        : (await browser.tabs.query({ windowId })).find((each) => onPage(each));
      if (tab?.id !== undefined) {
        await browser.tabs.update(tab.id, { active: true });
        const shown = await firefoxTabs
          .run(tab.id, showPassage, [passage.start, passage.end ?? ""])
          .catch(() => false);
        if (shown) return true;
      }
      // No tab on that page, or the page no longer has the words: the browser opens it and highlights them itself.
      await browser.tabs.create({ url: uri, windowId });
      return true;
    },
  });
  frame = panel.frame;

  const watch = (tabId: number): void => {
    void firefoxTabs
      .run(tabId, watchView, [appOrigins(app), VISIBLE_MAX])
      .catch((error: unknown) => {
        const why =
          error instanceof Error && error.message !== ""
            ? error.message
            : "the browser denied access";
        views.set(tabId, { unreadable: why.slice(0, 200) });
        if (tabId === front?.id) give();
      });
  };
  /** The tab now in front: the chat is pointed at it, as the chip under the box shows. */
  const show = (tab: browser.tabs.Tab): void => {
    front = tab;
    follower.front(tab.id ?? null);
    give();
  };
  if (front?.id !== undefined) watch(front.id);

  /** The latest tab brought to the front: an earlier switch's answer that comes after it is dropped. */
  let latest = front?.id;
  browser.tabs.onActivated.addListener((now) => {
    if (now.windowId !== windowId) return;
    latest = now.tabId;
    void browser.tabs
      .get(now.tabId)
      .then((tab) => {
        if (latest !== now.tabId) return;
        show(tab);
        watch(now.tabId);
      })
      .catch(() => undefined);
  });
  browser.tabs.onUpdated.addListener((updated, change, next) => {
    if (change.url !== undefined) {
      selections.delete(updated);
      views.delete(updated);
      sentWords.delete(updated);
    }
    if (updated !== front?.id) return;
    if (change.status === "complete") watch(updated);
    if (change.title !== undefined || change.url !== undefined || change.status === "complete")
      show(next);
  });
  browser.tabs.onRemoved.addListener((closed) => {
    selections.delete(closed);
    views.delete(closed);
    sentWords.delete(closed);
    if (owned.delete(closed))
      void browser.storage.session.set({ [ownedKey(windowId)]: [...owned] });
  });
  browser.runtime.onMessage.addListener((message, sender) => {
    const from = sender.tab;
    if (from?.id === undefined || from.windowId !== windowId) return;
    const sent = message as {
      type?: unknown;
      selection?: unknown;
      visible?: unknown;
      video?: unknown;
    };
    if (sent.type !== "omp-app-view" || typeof sent.visible !== "string") return;
    if (typeof sent.selection === "string") selections.set(from.id, sent.selection.trim());
    views.set(from.id, {
      visible: sent.visible.slice(0, VISIBLE_MAX + 100),
      video: typeof sent.video === "string" ? sent.video.slice(0, 1_000) : "",
    });
    if (from.id === front?.id) give();
  });
  // A switch between the first look and the listeners above was not heard: look once more.
  const [now] = await browser.tabs.query({ active: true, windowId });
  if (now?.id !== undefined && now.id !== front?.id && latest === front?.id) {
    latest = now.id;
    show(now);
    watch(now.id);
  }
}

async function start(): Promise<void> {
  const app = await storedAppAddress();
  if (app === null) {
    askForAddress();
    return;
  }
  const windowId = await servedWindow(location.search);
  if (windowId === undefined) {
    root.replaceChildren(
      element("p", {
        className: "setup",
        textContent: "There is no browser window for this chat.",
      }),
    );
    return;
  }
  await showChat(app, windowId);
  // Options changed where omp app is (and forgot the key): the panel loads again, for the new address.
  browser.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && STORED.app in changes) location.reload();
  });
}

void start();
