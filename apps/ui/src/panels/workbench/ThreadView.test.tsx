// @vitest-environment jsdom
import type { AppClient } from "@omp-app/client";
import { type WorkThreadEntry, WorkThreadId, WorkThreadsPort } from "@omp-app/contracts";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { testPage } from "../../testPage";
import { ThreadView } from "./WorkbenchPanel";

vi.mock("../../chat/MessageBox", async (original) => ({
  ...(await original<object>()),
  MessageBox: () => null,
}));

/** Each row is so high, and the view shows three of them. */
const ROW = 100;
const VIEW = 3 * ROW;
const MINUTE = 60_000;
/** Another one in each test: the page keeps where one was left. */
let thread = WorkThreadId.parse("themove0");
let tests = 0;
const ALL_READ = 1e12;
const chat = { kind: "chat", threadId: "chat-a", title: null };

const rowsIn = () => [...document.querySelectorAll<HTMLElement>("[data-entry]")];
const ids = () => rowsIn().map((row) => row.dataset.entry);
const view = () => document.querySelector("ol[aria-label=Timeline]")?.parentElement as HTMLElement;
/** The row at the top of the view. */
const first = () => ids()[Math.ceil(view().scrollTop / ROW)];

const laid = ["getBoundingClientRect", "scrollHeight", "clientHeight", "scrollTop"] as const;
const before = laid.map((name) => [
  name,
  Object.getOwnPropertyDescriptor(HTMLElement.prototype, name),
]);
beforeEach(() => {
  tests += 1;
  thread = WorkThreadId.parse(`themove${tests}`);
  document.body.innerHTML = "";
  // jsdom has neither, and nothing here turns on them.
  const watcher = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  vi.stubGlobal("IntersectionObserver", watcher);
  vi.stubGlobal("ResizeObserver", watcher);
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  const tops = new WeakMap<object, number>();
  const high = () => Math.max(VIEW, rowsIn().length * ROW);
  const as = (get: (this: HTMLElement) => unknown, set?: (this: HTMLElement, to: number) => void) =>
    ({ configurable: true, get, ...(set === undefined ? {} : { set }) }) as PropertyDescriptor;
  Object.defineProperties(HTMLElement.prototype, {
    getBoundingClientRect: {
      configurable: true,
      value(this: HTMLElement) {
        const at = rowsIn().indexOf(this);
        return new DOMRect(0, at < 0 ? 0 : at * ROW - view().scrollTop, ROW, ROW);
      },
    },
    scrollHeight: as(high),
    clientHeight: as(() => VIEW),
    scrollTop: as(
      function () {
        return tops.get(this) ?? 0;
      },
      function (to) {
        tops.set(this, Math.max(0, Math.min(to, high() - VIEW)));
      },
    ),
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  for (const [name, was] of before as [string, PropertyDescriptor | undefined][]) {
    delete (HTMLElement.prototype as unknown as Record<string, unknown>)[name];
    if (was !== undefined) Object.defineProperty(HTMLElement.prototype, name, was);
  }
});

/** A thread of `count` entries a minute apart, its opening and then updates, on a server that has it as read up to `seenAt`. */
function serverWith(count: number, seenAt: number, more: Record<number, object> = {}) {
  const entry = (at: number) => ({
    id: `e${at}`,
    at: at * MINUTE,
    by: chat,
    ...(at === 1
      ? { type: "created", title: "The move", kind: "task", text: "Plan it.", owner: "chat-a" }
      : { type: "update", text: `Step ${at}.` }),
    ...more[at],
  });
  const entries = Array.from({ length: count }, (_, at) => entry(at + 1));
  const said = { seenAt };
  const summary = () => ({
    id: thread,
    title: "The move",
    kind: "task",
    state: "open",
    owner: "chat-a",
    createdAt: 1,
    createdBy: chat,
    updatedAt: entries.length * MINUTE,
    heardAt: entries.length * MINUTE,
    progress: null,
    unanswered: 0,
    links: [],
    last: null,
    entries: entries.length,
    seenAt: said.seenAt,
  });
  const never = () => new Promise(() => undefined);
  const answers: Record<string, () => unknown> = {
    read: () => ({ summary: summary(), entries: [...entries] }),
    list: () => ({ threads: [summary()], mainChat: null, chats: [] }),
  };
  const port = new Proxy(
    {},
    {
      get: (_, name: string) => () =>
        answers[name] === undefined ? never() : Promise.resolve(answers[name]()),
    },
  );
  const mute = new Proxy({}, { get: () => never });
  const hears = new Set<(event: unknown) => void>();
  const client = {
    connectionState: "open",
    port: (of: { name: string }) => (of.name === WorkThreadsPort.name ? port : mute),
    subscribe: (of: { name: string }, event: string) =>
      of.name !== WorkThreadsPort.name || event !== "changed"
        ? never()
        : Promise.resolve({
            onEvent: (hear: (event: unknown) => void) => {
              hears.add(hear);
              return () => hears.delete(hear);
            },
            unsubscribe: () => Promise.resolve(),
          }),
    onOutage: () => () => undefined,
    onConnectionState: () => () => undefined,
    hasCapability: () => false,
    noteEvent: () => undefined,
    noteTrace: () => undefined,
    quietMs: () => 10_000,
    callsWaiting: 0,
  } as unknown as AppClient;
  const tell = (come?: unknown) => {
    for (const hear of hears)
      hear({ id: thread, summary: summary(), ...(come === undefined ? {} : { entry: come }) });
  };
  return {
    client,
    /** The chat posts one more. */
    posts: () => {
      const come = entry(entries.length + 1) as unknown as WorkThreadEntry;
      entries.push(come as never);
      tell(come);
    },
    /** The page said that it was read. */
    isRead: () => {
      said.seenAt = ALL_READ;
      tell();
    },
  };
}
const open = (client: AppClient, at?: string) => (
  <ThreadView client={client} id={thread} chat={null} onBack={() => undefined} at={at} />
);
const asks = {
  type: "question",
  questions: [{ id: "q", question: "Go on?", options: [], multi: false }],
};

test("opened for an entry that is folded away, a thread unfolds there", async () => {
  const { client } = serverWith(12, ALL_READ);
  const { now } = await testPage(open(client, "e6"));
  await now(() => undefined);
  expect(ids()).toContain("e6");
  expect(document.querySelector("[aria-expanded=true]")?.textContent).toBe("9 earlier updates");
  expect(first()).toBe("e6");
});

test("a long thread has its rows at once though most of it is folded", async () => {
  const { client } = serverWith(200, ALL_READ);
  const { now } = await testPage(open(client));
  await now(() => undefined);
  expect(ids()).toEqual(["e1", "e2", "earlier-e3", "e200"]);
});

test("one that waits for an answer opens at the first words that were not read, with what was read before them folded", async () => {
  const { client } = serverWith(200, 195 * MINUTE, { 190: asks });
  const { now } = await testPage(open(client));
  await now(() => undefined);
  expect(first()).toBe("e196");
});

test("where one left off is there when it is opened again, though it was read and is folded since", async () => {
  const { client, isRead } = serverWith(12, 3 * MINUTE);
  const { now, draw } = await testPage(open(client));
  await now(() => undefined);
  view().scrollTop = ids().indexOf("e6") * ROW;
  await now(() => {
    view().dispatchEvent(new Event("scroll"));
    isRead();
  });
  await draw(<p>The list</p>);
  await draw(open(client));
  await now(() => undefined);
  expect(first()).toBe("e6");
});

test("what comes does not take one away from what was just unfolded at the end, and is followed from the end", async () => {
  const { client, posts } = serverWith(12, ALL_READ);
  const { now } = await testPage(open(client));
  await now(() => undefined);
  await now(() => posts());
  expect(ids().at(-1)).toBe("e13");
  expect(view().scrollTop).toBe(ids().length * ROW - VIEW);
  const at = view().scrollTop;
  await now(() => document.querySelector<HTMLElement>("[data-entry=earlier-e3] button")?.click());
  expect(ids()).toContain("e7");
  await now(() => posts());
  expect(ids().at(-1)).toBe("e14");
  expect(view().scrollTop).toBe(at);
});
