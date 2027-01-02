import { expect, test } from "bun:test";
import { OWN_PAGES_REFUSED, OwnPages } from "./own-pages";

const APP = "https://app.example/#chat";
const NEWS = "https://news.example/";

type Message = Record<string, unknown>;

/** A chat's socket to the relay with the guard in it; what each side got, in order. */
function between() {
  const chat: Message[] = [];
  const relay: Message[] = [];
  const pages = new OwnPages({
    origins: () => ["https://app.example"],
    toChat: (data) => void chat.push(JSON.parse(data as string)),
    toRelay: (data) => void relay.push(JSON.parse(data as string)),
  });
  let id = 0;
  const tells = (method: string, params: unknown, sessionId?: string) =>
    pages.fromRelay(JSON.stringify({ sessionId, method, params }));
  return {
    chat,
    relay,
    /** The calls of the chat that reached the relay, without the guard's own. */
    reached: () => relay.filter(({ id }) => (id as number) > 0).map(({ method }) => method),
    asks: (method: string, params: unknown = {}, sessionId?: string) => {
      id += 1;
      pages.fromChat(JSON.stringify({ id, method, params, sessionId }));
      return id;
    },
    answers: (to: number, result: unknown, sessionId?: string) =>
      pages.fromRelay(JSON.stringify({ id: to, sessionId, result })),
    tells,
    /** The news stands in a tab, and the chat has sessions with both. */
    drivesNews: () => {
      tells("Target.targetCreated", info("tab-2", NEWS, "tab"));
      tells("Target.targetCreated", info("page-2", NEWS));
      tells("Target.attachedToTarget", { sessionId: "st", ...info("tab-2", NEWS, "tab") });
      tells("Target.attachedToTarget", { sessionId: "sp", ...info("page-2", NEWS) }, "st");
    },
  };
}
const info = (targetId: string, url: string, type = "page") => ({
  targetInfo: { targetId, url, type },
});
const refused = expect.objectContaining({
  error: expect.objectContaining({ message: OWN_PAGES_REFUSED }),
});
/** The chat is told its tab with the news is gone, as the relay tells it of a tab that was closed. */
const GONE = [
  {
    sessionId: "st",
    method: "Target.detachedFromTarget",
    params: { sessionId: "sp", targetId: "page-2" },
  },
  { method: "Target.detachedFromTarget", params: { sessionId: "st", targetId: "tab-2" } },
  { method: "Target.targetDestroyed", params: { targetId: "page-2" } },
  { method: "Target.targetDestroyed", params: { targetId: "tab-2" } },
];

test("a tab with the app is not there for the chat, and none can be opened or sent there", () => {
  const { chat, reached, asks, answers, tells } = between();
  tells("Target.targetCreated", info("page-1", APP));
  tells("Target.targetCreated", info("page-2", NEWS));
  // The guard asked to be told of tabs, the chat did not yet.
  expect(chat).toEqual([]);
  asks("Target.setDiscoverTargets", { discover: true });
  tells("Target.targetCreated", info("page-1", APP));
  tells("Target.targetCreated", info("page-2", NEWS));
  expect(chat).toEqual([{ method: "Target.targetCreated", params: info("page-2", NEWS) }]);
  answers(asks("Target.getTargets"), {
    targetInfos: [info("page-1", APP).targetInfo, info("page-2", NEWS).targetInfo],
  });
  expect(chat.at(-1)?.result).toEqual({ targetInfos: [info("page-2", NEWS).targetInfo] });

  asks("Target.attachToTarget", { targetId: "page-1", flatten: true });
  asks("Target.closeTarget", { targetId: "page-1" });
  asks("Target.createTarget", { url: APP });
  asks("Page.navigate", { url: APP }, "s-2");
  asks("OMP.navigateTab", { targetId: "page-2", action: "goto", url: APP });
  expect(reached()).toEqual(["Target.setDiscoverTargets", "Target.getTargets"]);
  expect(chat.slice(-5)).toEqual(Array(5).fill(refused));
});

test("a tab the chat names itself is let go again as the relay says whose it is", () => {
  const { chat, relay, reached, asks, answers, tells } = between();
  const call = asks("Target.attachToTarget", { targetId: "page-1", flatten: true });
  tells("Target.attachedToTarget", { sessionId: "s-1", ...info("page-1", APP) });
  answers(call, { sessionId: "s-1" });
  expect(chat).toEqual([refused]);
  expect(relay.at(-1)).toMatchObject({
    method: "Target.detachFromTarget",
    params: { sessionId: "s-1" },
  });
  // The relay's answers to the guard's own calls are nobody's.
  for (const { id } of relay) if ((id as number) < 0) answers(id as number, {});
  tells("Target.detachedFromTarget", { sessionId: "s-1", targetId: "page-1" });
  expect(chat).toHaveLength(1);
  asks("Runtime.evaluate", { expression: "document.body.innerText" }, "s-1");
  expect(chat.at(-1)).toEqual(refused);
  expect(reached()).toEqual(["Target.attachToTarget"]);
});

test("a tab that goes to the app while the chat drives it is taken away, and is there again once it left", () => {
  const { chat, asks, answers, tells, drivesNews } = between();
  asks("Target.setDiscoverTargets", { discover: true });
  drivesNews();
  const click = asks("Runtime.evaluate", { expression: "link.click()" }, "sp");
  chat.length = 0;
  tells("Page.frameNavigated", { frame: { id: "f-0", url: APP } }, "sp");
  // The call under way says why.
  expect(chat).toEqual([expect.objectContaining({ id: click, sessionId: "sp" }), ...GONE]);
  expect(chat[0]).toEqual(refused);
  chat.length = 0;
  answers(click, { result: { value: "what the app shows" } }, "sp");
  tells("Runtime.consoleAPICalled", { args: ["what the app says"] }, "sp");
  tells("Target.targetInfoChanged", info("tab-2", APP, "tab"));
  tells("Target.targetInfoChanged", info("page-2", APP));
  expect(chat).toEqual([]);
  tells("Target.targetInfoChanged", info("page-2", NEWS));
  expect(chat).toEqual([{ method: "Target.targetCreated", params: info("page-2", NEWS) }]);
});

test("a tab whose address says so first is taken away all the same", () => {
  const { chat, asks, tells, drivesNews } = between();
  asks("Target.setDiscoverTargets", { discover: true });
  drivesNews();
  chat.length = 0;
  tells("Target.targetInfoChanged", info("tab-2", APP, "tab"));
  tells("Target.targetInfoChanged", info("page-2", APP));
  expect(new Set(chat.map((message) => JSON.stringify(message)))).toEqual(
    new Set(GONE.map((message) => JSON.stringify(message))),
  );
});

const framed = {
  frameTree: { frame: { url: NEWS }, childFrames: [{ frame: { url: APP, parentId: "f-0" } }] },
};
test.each<[string, (on: ReturnType<typeof between>) => void]>([
  [
    "as the chat begins to use the page",
    ({ relay, answers }) => {
      const look = relay.find(({ method }) => method === "Page.getFrameTree");
      answers(look?.id as number, framed, "sp");
    },
  ],
  [
    "as it opens",
    ({ tells }) =>
      tells("Page.frameNavigated", { frame: { id: "f-1", parentId: "f-0", url: APP } }, "sp"),
  ],
  [
    "in a page of another site, where it has a session of its own",
    ({ tells }) =>
      tells("Target.attachedToTarget", { sessionId: "sf", ...info("f-1", APP, "iframe") }, "sp"),
  ],
])("a page with the app in a panel is taken away: %s", (_, happens) => {
  const on = between();
  on.asks("Target.setDiscoverTargets", { discover: true });
  on.drivesNews();
  on.asks("Target.setAutoAttach", { autoAttach: true }, "sp");
  // Not looked at while the chat only connects, as it does to every tab of the browser.
  expect(on.relay.filter(({ method }) => method === "Page.getFrameTree")).toEqual([]);
  on.asks("Runtime.evaluate", { expression: "1" }, "sp");
  on.chat.length = 0;
  happens(on);
  expect(on.chat).toEqual([refused, refused, ...GONE]);
  // Another look may find the panel closed: the tab is not at the app's address.
  on.asks("Target.attachToTarget", { targetId: "page-2", flatten: true });
  expect(on.reached().at(-1)).toBe("Target.attachToTarget");
});

test("the key of the person's device is in no answer, and no chat sets or deletes it", () => {
  const key = "k".repeat(43);
  const device = { name: "omp-app-device-4471", value: key, domain: "app.example" };
  const other = { name: "sid", value: "1", domain: "news.example" };
  const { chat, reached, asks, answers, tells } = between();
  for (const method of ["Network.getCookies", "Network.getAllCookies", "Storage.getCookies"]) {
    answers(asks(method, {}, "sp"), { cookies: [device, other] }, "sp");
    expect(chat.at(-1)?.result).toEqual({ cookies: [other] });
  }
  // Nor where Chrome tells what a request carried.
  tells(
    "Network.requestWillBeSentExtraInfo",
    {
      associatedCookies: [{ cookie: device }, { cookie: other }],
      headers: { cookie: `a=1; omp-app-device=${key}; sid=1` },
    },
    "sp",
  );
  expect(JSON.stringify(chat.at(-1))).not.toContain(key);
  expect(JSON.stringify(chat.at(-1))).toContain("a=1; omp-app-device=; sid=1");

  const before = reached().length;
  asks("Network.setCookie", device, "sp");
  asks("Network.setCookies", { cookies: [other, device] }, "sp");
  asks("Storage.setCookies", { cookies: [device] });
  asks("Network.deleteCookies", { name: "omp-app-device" }, "sp");
  expect(chat.slice(-4).every(({ error }) => error !== undefined)).toBe(true);
  expect(reached()).toHaveLength(before);
  asks("Storage.setCookies", { cookies: [other] });
  asks("Network.deleteCookies", { name: "sid" }, "sp");
  expect(reached()).toHaveLength(before + 2);
});

test("a script for the pages to come runs in every page but the app's", () => {
  const { chat, relay, asks } = between();
  const runsAt = (origin: string, source: unknown) => {
    const page = { self: { origin }, ran: false };
    new Function("self", "page", String(source))(page.self, page);
    return page.ran;
  };
  asks("Page.addScriptToEvaluateOnNewDocument", { source: "page.ran = true // now" }, "sp");
  const { params } = relay.at(-1) as { params: { source: string } };
  expect(runsAt("https://news.example", params.source)).toBe(true);
  expect(runsAt("https://app.example", params.source)).toBe(false);
  asks("Page.reload", { scriptToEvaluateOnLoad: "page.ran = true" }, "sp");
  const reload = relay.at(-1)?.params as { scriptToEvaluateOnLoad: string };
  expect(runsAt("https://app.example", reload.scriptToEvaluateOnLoad)).toBe(false);

  // What would close the block it stands in does not reach the browser.
  const { length } = relay;
  for (const source of ["} page.ran = true; {", "}); page.ran = true; (() => {", "/*", "`"])
    asks("Page.addScriptToEvaluateOnNewDocument", { source }, "sp");
  expect(relay).toHaveLength(length);
  expect(chat.at(-1)?.error).toMatchObject({ message: expect.stringContaining("syntax error") });
});

test("everything else passes as it is, also what only looks like it", () => {
  const { chat, relay, asks, answers, tells } = between();
  const call = asks("Page.navigate", { url: NEWS }, "sp");
  expect(relay.at(-1)).toEqual({
    id: call,
    method: "Page.navigate",
    params: { url: NEWS },
    sessionId: "sp",
  });
  tells("Network.requestWillBeSent", { documentURL: APP, request: { url: APP } }, "sp");
  tells("Page.frameNavigated", { frame: { id: "f-0", url: NEWS } }, "sp");
  answers(call, { data: '"method":"Target.targetCreated"' }, "sp");
  answers(99, { targetInfo: { url: APP } });
  expect(chat).toHaveLength(4);
});
