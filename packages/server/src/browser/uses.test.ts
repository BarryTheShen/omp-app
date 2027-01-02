import { afterEach, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ThreadId } from "@omp-app/contracts";
import { brand } from "@omp-app/contracts/brand";
import type { ApproveAnswer } from "@omp-app/contracts/chat-host";
import { removeTree } from "../modules/A1/fs/remove-tree";
import type { Asked, Verdict } from "./chat-line";
import type { EdgeTab } from "./edge-relay";
import { ASKED, ChatsInBrowser } from "./uses";
import { UsesBook } from "./uses-book";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const each of cleanup.splice(0).reverse()) await each();
});

const [MAIL, FORMS] = ["mail", "forms"].map((id) => ThreadId.parse(id)) as [ThreadId, ThreadId];
const MINUTE = 60_000;

/** The rules over a book in a folder of their own, with the clock, the chats and the person in hand. */
async function rules(folder?: string) {
  const dir = folder ?? (await mkdtemp(join(tmpdir(), "omp-app-uses-")));
  if (folder === undefined) cleanup.push(() => removeTree(dir));
  const at = {
    now: 1_000_000,
    where: "Edge on laptop" as string | null,
    older: false,
    doing: "Filling the form",
    asked: true,
  };
  const busy = new Set<ThreadId>([MAIL, FORMS]);
  const notices: [ThreadId, string][] = [];
  const asked: { chat: ThreadId; text: string; answer: (said: ApproveAnswer | null) => void }[] =
    [];
  const withdrawn: ThreadId[] = [];
  /** The chats whose connections to the browser were ended. */
  const unlinked: string[] = [];
  /** What waits for a change. */
  const waiting: (() => void)[] = [];
  const book = await UsesBook.open(dir);
  const bars: string[] = [];
  /** The tabs that are open in the browser, and those whose form holds something. */
  const open = new Map<string, EdgeTab>();
  const filled = new Set<string>();
  const films: string[] = [];
  const uses = new ChatsInBrowser({
    book,
    bars: {
      at: (tab, { chat }, { method }) => void bars.push(`${chat} ${method} in ${tab}`),
      lets: () => true,
      resume: (tab, { chat }) => void bars.push(`${chat} asks in ${tab}`),
      asked: () => at.asked,
      show: (tab, { chat, paused }) =>
        void bars.push(`${chat} ${paused ? "waits" : "works"} in ${tab}`) as never,
      pause: (chat, paused) => void bars.push(`${chat} ${paused ? "waits" : "goes on"}`),
      end: (chat, tab) => void bars.push(`${chat} leaves ${tab ?? "all"}`),
      says: () => "Typing in “Rule name”",
    },
    tabs: {
      close: async (tab) => void open.delete(tab),
      filled: async (tab) => filled.has(tab),
      films: (tab, on) => void films.push(`${tab} ${on}`),
    },
    where: () => at.where,
    awake: () => null,
    busy: (chat) => busy.has(chat),
    doing: () => at.doing,
    titleOf: async (chat) => `The ${chat}`,
    ask: (chat, { prompt }) => {
      const { promise, resolve } = Promise.withResolvers<ApproveAnswer | null>();
      asked.push({ chat, text: prompt.compact, answer: resolve });
      return { answer: promise, withdraw: () => void withdrawn.push(chat) };
    },
    tell: (chat, text) => void notices.push([chat, text]),
    changed: () => {
      for (const look of waiting.splice(0)) look();
    },
    unlink: (chats) => void unlinked.push(...chats),
    olderChats: () => at.older,
    now: () => at.now,
  });
  uses.start();
  cleanup.push(() => uses.close());
  const asks = (chat: string | null, asked: Asked): Verdict => {
    const verdict = uses.judge(chat, asked);
    if (verdict === "go") void uses.used(chat, asked);
    return verdict;
  };
  const call = (chat: string | null, tab: string | null = null, method = "Page.navigate") =>
    asks(chat, { call: { method }, tab, framed: false, connects: false, waited: false });
  /** The chat opens tabs, and the browser shows them. */
  const opens = (chat: ThreadId, ...tabs: string[]) => {
    for (const tab of tabs) {
      uses.opened(chat, tab);
      open.set(tab, { id: `PAGE${tab}`, url: `https://${tab}/`, title: tab, active: false });
    }
    uses.seen([...open.values()]);
  };
  /** The person answers the newest question. */
  const says = async (said: ApproveAnswer | null) => {
    asked.at(-1)?.answer(said);
    await Bun.sleep(0);
  };
  return {
    dir,
    at,
    busy,
    bars,
    open,
    filled,
    films,
    notices,
    asked,
    withdrawn,
    unlinked,
    waiting,
    book,
    uses,
    asks,
    call,
    opens,
    says,
  };
}

const no = (verdict: Verdict): string =>
  verdict !== "go" && "no" in verdict ? verdict.no : `not refused: ${JSON.stringify(verdict)}`;

test("a chat's first call asks the person once, and the call goes on with their yes; the other chat is asked about by itself", async () => {
  const { call, asked, says, notices } = await rules();
  expect(call("mail")).toEqual({ wait: ASKED, for: "answer" });
  expect(call("mail", "one.1")).toEqual({ wait: ASKED, for: "answer" });
  expect(asked.map(({ chat }) => chat)).toEqual([MAIL]);
  expect(asked[0]?.text).toContain("Edge on laptop. Reason: Filling the form.");
  await says("once");
  expect(call("mail", "one.1")).toBe("go");
  // The call that waited goes on by itself: no notice beside it.
  expect(notices).toEqual([]);
  expect(call("forms")).toEqual({ wait: ASKED, for: "answer" });
  expect(asked.map(({ chat }) => chat)).toEqual([MAIL, FORMS]);
});

test("a chat that was told to wait for the answer gets it as a notice", async () => {
  const { call, uses, says, notices } = await rules();
  const verdict = call("mail");
  if (verdict === "go" || !("wait" in verdict)) throw new Error("it was not asked");
  uses.gaveUp("mail", verdict);
  await says("session");
  expect(notices.map(([chat]) => chat)).toEqual([MAIL]);
  expect(notices[0]?.[1]).toContain("from now on");
});

test("after a no, or a Stop, the chat is refused and does not ask again until the person writes in it", async () => {
  const { call, uses, says, asked, at } = await rules();
  call("mail");
  await says("deny");
  expect(no(call("mail"))).toContain("did not let this chat use their browser");
  expect(asked).toHaveLength(1);
  uses.heard(MAIL);
  call("mail");
  expect(asked).toHaveLength(2);
  await says("once");
  expect(call("mail")).toBe("go");
  uses.stop(MAIL);
  at.now += 600 * MINUTE;
  expect(no(call("mail"))).toContain("stopped this chat's use of their browser");
  expect(asked).toHaveLength(2);
  uses.heard(MAIL);
  call("mail");
  expect(asked).toHaveLength(3);
});

test("a chat that is always allowed goes on after a Stop once the person writes in it, until they take that back", async () => {
  const { call, uses, says, asked } = await rules();
  call("mail");
  await says("session");
  uses.does(MAIL, "stop");
  expect(uses.list().uses).toMatchObject([{ state: "stopped", always: true }]);
  expect(no(call("mail"))).toContain("stopped this chat's use of their browser");
  uses.heard(MAIL);
  expect(call("mail")).toBe("go");
  uses.does(MAIL, "end");
  expect(uses.list().uses).toEqual([]);
  expect(no(call("mail"))).toContain("stopped this chat's use of their browser");
  uses.heard(MAIL);
  call("mail");
  expect(asked).toHaveLength(2);
});

test("the person answers from a page of the app too, and the question in the chat goes", async () => {
  const { call, uses, asked, withdrawn, says } = await rules();
  for (const chat of ["mail", "forms"]) call(chat);
  expect(uses.list().uses).toMatchObject([
    { chat: MAIL, state: "asked", doing: "Filling the form" },
    { chat: FORMS, state: "asked" },
  ]);
  uses.does(MAIL, "allow");
  uses.does(FORMS, "deny");
  expect(withdrawn).toEqual([MAIL, FORMS]);
  expect(call("mail")).toBe("go");
  expect(no(call("forms"))).toContain("did not let this chat use their browser");
  // Answered already, on another device: nothing changes.
  uses.does(MAIL, "deny");
  await says(null);
  expect(call("mail")).toBe("go");
  expect(asked).toHaveLength(2);
});

test("a tab is one chat's at a time: another is told whose it is, and may take it once it was left for half an hour", async () => {
  const { call, uses, says, at, busy } = await rules();
  await Bun.sleep(0);
  for (const chat of ["mail", "forms"]) {
    call(chat);
    await says("session");
  }
  expect(call("mail", "one.1")).toBe("go");
  expect(no(call("forms", "one.1"))).toContain("“The mail”");
  expect([uses.isOthers("one.1", "forms"), uses.isOthers("one.1", "mail")]).toEqual([true, false]);
  expect(call("forms", "one.2")).toBe("go");
  // Left, but its chat is still at work.
  at.now += 31 * MINUTE;
  expect(no(call("forms", "one.1"))).toContain("“The mail”");
  busy.delete(MAIL);
  expect(call("forms", "one.1")).toBe("go");
  expect(no(call("mail", "one.1"))).toContain("“The forms”");
  // One that its chat closes is nobody's.
  uses.opened(FORMS, "one.3");
  expect(call("forms", "one.3", "Target.closeTarget")).toBe("go");
  expect(call("mail", "one.3")).toBe("go");
});

test("a tab the person took over is no other chat's, however long its own rests", async () => {
  const { call, uses, says, at, busy } = await rules();
  for (const chat of ["mail", "forms"]) {
    call(chat);
    await says("session");
  }
  call("mail", "one.1");
  uses.take(MAIL);
  busy.delete(MAIL);
  uses.rested(MAIL);
  at.now += 31 * MINUTE;
  expect(no(call("forms", "one.1"))).toContain("works in this tab");
  uses.give(MAIL);
  expect(call("forms", "one.1")).toBe("go");
});

test("a chat may close tabs of the person, but not one with something typed and not sent", async () => {
  const { call, uses, says, filled, waiting } = await rules();
  call("mail");
  await says("session");
  filled.add("letter");
  const wait = { wait: expect.stringContaining("does not answer"), for: "tab" as const };
  for (const method of ["Target.closeTarget", "Page.close"]) {
    // The page is asked first, and the call waits for what it says.
    expect(call("mail", "old", method)).toEqual(wait);
    expect(call("mail", "letter", method)).toEqual(wait);
    const then = new Map<string, Verdict>();
    const look = (tab: string) => {
      const verdict = call("mail", tab, method);
      if (verdict === "go" || "no" in verdict) then.set(tab, verdict);
      else waiting.push(() => look(tab));
    };
    look("old");
    look("letter");
    await Bun.sleep(0);
    expect(then.get("old")).toBe("go");
    expect(no(then.get("letter") as Verdict)).toContain("typed in this tab");
  }
  // Its own it closes as it likes.
  uses.opened(MAIL, "own");
  filled.add("own");
  expect(call("mail", "own", "Page.close")).toBe("go");
  expect(uses.list().uses[0]?.tabs).toEqual([]);
});

test("what omp calls by itself as it connects takes no tab", async () => {
  const { asks, call, says } = await rules();
  for (const chat of ["mail", "forms"]) {
    call(chat);
    await says("session");
  }
  const connecting = { call: { method: "Target.setAutoAttach" }, tab: "one.1", framed: false };
  expect(asks("mail", { ...connecting, connects: true, waited: false })).toBe("go");
  expect(call("forms", "one.1")).toBe("go");
});

test("a task's permission ends two hours after its last use or eight hours after it began, once the chat rests; an always stays", async () => {
  const { call, uses, says, at, busy, asked } = await rules();
  call("mail");
  await says("once");
  call("forms");
  await says("session");
  at.now += 100 * MINUTE;
  expect(call("mail", "one.1")).toBe("go");
  at.now += 100 * MINUTE;
  busy.clear();
  await uses.look();
  expect(call("mail", "one.1")).toBe("go");
  at.now += 121 * MINUTE;
  busy.add(MAIL);
  await uses.look();
  expect(call("mail", "one.1")).toBe("go");
  at.now += 121 * MINUTE;
  busy.clear();
  await uses.look();
  call("mail");
  expect(asked).toHaveLength(3);
  await says("once");
  for (let hour = 0; hour < 9; hour += 1) {
    at.now += 60 * MINUTE;
    if (hour < 8) expect(call("mail", "one.1")).toBe("go");
    await uses.look();
  }
  call("mail");
  expect(asked).toHaveLength(4);
  expect(call("forms", "one.2")).toBe("go");
});

test("a task ends after eight hours for a chat at work too: the person is asked again, and it goes on in its tabs", async () => {
  const { call, uses, says, at, asked, bars, opens, open } = await rules();
  call("mail");
  await says("once");
  opens(MAIL, "one.1");
  for (let hour = 0; hour < 8; hour += 1) {
    at.now += 60 * MINUTE;
    expect(call("mail", "one.1")).toBe("go");
  }
  at.now += MINUTE;
  at.doing = "Sending the form";
  expect(call("mail", "one.1")).toEqual({ wait: ASKED, for: "answer" });
  expect(call("mail", "one.1")).toEqual({ wait: ASKED, for: "answer" });
  expect(asked.map(({ text }) => text.includes("Sending the form"))).toEqual([false, true]);
  expect(bars.at(-1)).toBe("mail leaves all");
  await says("once");
  expect(call("mail", "one.1")).toBe("go");
  // Its tab is its own still, and goes when the person says no the next time.
  expect(uses.list().uses[0]?.tabs).toHaveLength(1);
  at.now += 481 * MINUTE;
  call("mail", "one.1");
  await says("deny");
  expect(open.size).toBe(0);
});

test("a chat that waits for the browser over night hears once it is back, and after eight hours that its permission ended", async () => {
  const { call, uses, says, at, busy, notices } = await rules();
  const waits = async (what: "browser" | "tab") => {
    busy.add(MAIL);
    call("mail", "one.1");
    await says("once");
    call("mail", "one.1");
    if (what === "tab") uses.take(MAIL);
    uses.gaveUp("mail", { wait: "…", for: what });
    busy.delete(MAIL);
    uses.rested(MAIL);
    at.now += 300 * MINUTE;
    await uses.look();
    expect(notices.splice(0)).toEqual([]);
  };
  await waits("browser");
  uses.linked(true);
  expect(notices.splice(0)).toEqual([
    [MAIL, expect.stringContaining(`connected to ${brand.name}`)],
  ]);
  at.now += 200 * MINUTE;
  await uses.look();
  expect(notices).toEqual([]);

  for (const what of ["tab", "browser"] as const) {
    await waits(what);
    at.now += 200 * MINUTE;
    await uses.look();
    expect(notices.splice(0)).toEqual([[MAIL, expect.stringContaining("has ended")]]);
    expect(uses.list().uses).toEqual([]);
  }
});

test("a clock that is set back makes no permission longer", async () => {
  const { call, uses, says, at, busy, asked } = await rules();
  call("mail");
  await says("once");
  call("forms");
  await says("deny");
  busy.clear();
  at.now -= 1440 * MINUTE;
  await uses.look();
  at.now += 31 * MINUTE;
  call("forms");
  expect(asked).toHaveLength(3);
  at.now += 121 * MINUTE;
  await uses.look();
  expect(uses.list().uses).toMatchObject([{ chat: FORMS }]);
});

test("what the person said, whose tab is whose and an open question outlive the server", async () => {
  const first = await rules();
  first.call("mail");
  await first.says("once");
  first.call("mail", "one.1");
  first.uses.opened(MAIL, "one.2");
  first.call("forms");
  await first.book.settled();
  first.uses.close();

  const next = await rules(first.dir);
  next.at.now = first.at.now;
  expect(next.call("mail", "one.1")).toBe("go");
  expect(next.book.get(MAIL)?.tabs.map(({ id, opened }) => [id, opened])).toEqual([
    ["one.2", true],
    ["one.1", false],
  ]);
  // Put to the person again, with the same reason, once the browser it names is there.
  expect(next.asked).toEqual([]);
  next.uses.linked(true);
  expect(next.asked.map(({ chat }) => chat)).toEqual([FORMS]);
  await next.says("once");
  expect(next.call("forms", "one.3")).toBe("go");
});

test("a chat that gave up on a browser that was away hears once it is back, after its turn, and not when it used it meanwhile", async () => {
  const { asks, call, uses, says, notices, busy } = await rules();
  for (const chat of ["mail", "forms"]) {
    call(chat);
    await says("session");
    uses.gaveUp(chat, { wait: "away", for: "browser" });
  }
  // omp's own look at the page after the call that gave up waited too: the chat knows nothing of it.
  const omps = { call: { method: "Runtime.evaluate" }, tab: "one.2", framed: false };
  expect(asks("forms", { ...omps, connects: false, waited: true })).toBe("go");
  busy.delete(FORMS);
  uses.linked(true);
  expect(notices.map(([chat]) => chat)).toEqual([FORMS]);
  call("mail", "one.1");
  uses.rested(MAIL);
  expect(notices).toHaveLength(1);
  // Gone and back between two looks.
  uses.gaveUp("mail", { wait: "away", for: "browser" });
  uses.linked(true);
  expect(notices).toHaveLength(1);
  uses.rested(MAIL);
  expect(notices.map(([chat]) => chat)).toEqual([FORMS, MAIL]);
});

test("a chat's call waits while the person has taken the browser over, over a restart too, and the chat is told once it has it back", async () => {
  const first = await rules();
  first.call("mail");
  await first.says("session");
  first.call("mail", "one.1");
  first.uses.take(MAIL);
  await first.book.settled();
  first.uses.close();

  const { call, uses, notices, bars, busy } = await rules(first.dir);
  const over = { wait: expect.stringContaining("taken over the browser"), for: "tab" as const };
  expect(call("mail", "one.1")).toEqual(over);
  // The bar in the page is how the person gives it back.
  uses.linked(true);
  expect(bars).toEqual(["mail asks in one.1", "mail waits in one.1"]);
  uses.rested(MAIL);
  expect(bars).toHaveLength(2);
  uses.gaveUp("mail", { wait: "…", for: "tab" });
  uses.give(MAIL);
  expect(notices).toEqual([[MAIL, expect.stringContaining("Look at the page again")]]);
  expect(call("mail", "one.1")).toBe("go");
  // Given back while the chat's call waits, or while it rests, it needs no notice.
  uses.take(MAIL);
  busy.delete(MAIL);
  uses.give(MAIL);
  expect(notices).toHaveLength(1);
  expect(bars.slice(-2)).toEqual(["mail goes on", "mail leaves all"]);
});

test("what was pressed while nobody heard it comes before the chat's next call, after a restart too", async () => {
  const first = await rules();
  first.call("mail");
  await first.says("session");
  first.call("mail", "one.1");
  first.at.asked = false;
  expect(first.call("mail", "one.1")).toMatchObject({ for: "tab" });
  first.at.asked = true;
  expect(first.call("mail", "one.1")).toBe("go");
  await first.book.settled();
  first.uses.close();

  const { call, uses, bars, at } = await rules(first.dir);
  at.asked = false;
  expect(call("mail")).toMatchObject({ for: "tab" });
  expect(bars).toEqual(["mail asks in one.1"]);
  // The bar says Stop, and says it again until it knows that it was heard.
  uses.stop(MAIL);
  uses.stop(MAIL);
  at.asked = true;
  expect(no(call("mail", "one.1"))).toContain("stopped this chat's use");
  uses.heard(MAIL);
  expect(call("mail", "one.1")).toBe("go");
  expect(bars.filter((each) => each.includes("asks"))).toHaveLength(1);
});

test("a tab shows its chat's bar while the chat works in it, and no longer than its turn", async () => {
  const { call, uses, says, bars, busy } = await rules();
  call("mail");
  await says("session");
  uses.opened(MAIL, "one.1");
  call("mail", "one.1");
  call("mail", "one.1", "Target.closeTarget");
  uses.rested(MAIL);
  busy.delete(MAIL);
  call("mail", "one.2");
  expect(bars).toEqual(["mail Page.navigate in one.1", "mail leaves one.1", "mail leaves all"]);
});

test("once a chat has rested for ten minutes its tabs close, but those that hold something for the person", async () => {
  const { at, asks, call, uses, says, opens, open, filled, busy } = await rules();
  call("mail");
  await says("session");
  opens(MAIL, "read", "filled", "sent", "framed", "pressed", "looked-at", "shown");
  open.set("theirs", { id: "PAGEtheirs", url: "https://theirs/", title: "theirs", active: false });
  const fills = (tab: string, framed = false) =>
    asks("mail", {
      call: {
        method: "Runtime.callFunctionOn",
        params: { functionDeclaration: "e.dispatchEvent(x)" },
      },
      tab,
      framed,
      connects: false,
      waited: false,
    });
  call("mail", "theirs");
  for (const tab of ["filled", "sent"]) fills(tab);
  fills("framed", true);
  for (const tab of ["filled", "sent"]) filled.add(tab);
  uses.navigated("sent");
  uses.usedByPerson("pressed");
  call("mail", "shown", "Page.bringToFront");
  expect(uses.list().uses).toMatchObject([
    {
      chat: MAIL,
      title: "The mail",
      state: "works",
      always: true,
      at: "PAGEshown",
      finished: null,
    },
  ]);

  busy.delete(MAIL);
  uses.rested(MAIL);
  const active = open.get("looked-at");
  if (active !== undefined)
    uses.seen([...open.values()].map((tab) => ({ ...tab, active: tab.id === active.id })));
  uses.seen([...open.values()]);
  at.now += 9 * MINUTE;
  await uses.look();
  expect(uses.list().uses[0]?.state).toBe("rests");
  at.now += 2 * MINUTE;
  await uses.look();
  expect([...open.keys()]).toEqual(["filled", "framed", "pressed", "looked-at", "shown", "theirs"]);
  const [finished] = uses.list().uses;
  expect(finished).toMatchObject({ state: "finished", finished: { at: at.now, closed: 2 } });
  expect(finished?.tabs.map(({ title }) => title)).toEqual([
    "pressed",
    "looked-at",
    "filled",
    "framed",
    "shown",
  ]);
  // The person has seen them.
  uses.does(MAIL, "close");
  await Bun.sleep(0);
  expect([...open.keys()]).toEqual(["theirs"]);
  expect(uses.list().uses).toMatchObject([{ state: "rests", tabs: [], finished: null }]);
});

test("a tab that the chat's press opened is the chat's, and one that the person opened is not", async () => {
  const { call, uses, says, opens, open, films } = await rules();
  call("mail");
  await says("session");
  opens(MAIL, "list");
  uses.opensPage(MAIL, "https://next/");
  const tab = (id: string, url: string) =>
    open.set(id, { id: `PAGE${id}`, url, title: id, active: false });
  // It is listed before it has its address.
  tab("next", "about:blank");
  uses.seen([...open.values()]);
  tab("next", "https://next/");
  tab("theirs", "https://theirs/");
  uses.seen([...open.values()]);
  // Once: the next with that address is another's.
  tab("again", "https://next/");
  uses.seen([...open.values()]);
  expect(uses.list().uses[0]?.tabs.map(({ title }) => title)).toEqual(["list", "next"]);

  call("mail", "next", "Page.startScreencast");
  call("mail", "next", "Page.stopScreencast");
  expect(films).toEqual(["next true", "next false"]);
});

test("what was kept for the person is listed for two hours", async () => {
  const { at, call, uses, says, opens, open, busy } = await rules();
  call("mail");
  await says("session");
  opens(MAIL, "kept", "read");
  call("mail", "kept", "Page.bringToFront");
  busy.delete(MAIL);
  uses.rested(MAIL);
  at.now += 11 * MINUTE;
  await uses.look();
  expect(uses.list().uses).toMatchObject([{ state: "finished", tabs: [{ title: "kept" }] }]);
  at.now += 110 * MINUTE;
  await uses.look();
  expect(uses.list().uses).toMatchObject([{ state: "rests", tabs: [], finished: null }]);
  expect([...open.keys()]).toEqual(["kept"]);
});

test("the browser's computer is needed while a chat works there and until its tabs are closed, and not while the person has it", async () => {
  const { at, busy, call, uses, says, opens } = await rules();
  call("mail");
  expect(uses.needsComputer()).toBe(false);
  await says("once");
  opens(MAIL, "one");
  expect(uses.needsComputer()).toBe(true);
  uses.does(MAIL, "take");
  expect(uses.needsComputer()).toBe(false);
  uses.does(MAIL, "give");
  expect(uses.needsComputer()).toBe(true);
  // In the same turn it waits for the person, or hangs.
  at.now += 31 * MINUTE;
  expect(uses.needsComputer()).toBe(false);
  call("mail", "one");
  expect(uses.needsComputer()).toBe(true);
  // The turn is over: its tab is still to be closed.
  busy.delete(MAIL);
  uses.rested(MAIL);
  expect(uses.needsComputer()).toBe(true);
  at.now += 11 * MINUTE;
  await uses.look();
  expect(uses.needsComputer()).toBe(false);
});

test("Stop closes what the chat opened once the chat knows, and it is in the person's list no more", async () => {
  const { call, uses, says, opens, open } = await rules();
  expect(uses.list()).toEqual({ where: "Edge on laptop", awake: null, uses: [] });
  call("mail");
  expect(uses.list().uses).toMatchObject([{ state: "asked", tabs: [] }]);
  await says("once");
  opens(MAIL, "one", "two");
  uses.usedByPerson("two");
  uses.does(MAIL, "stop");
  expect(uses.list().uses).toEqual([]);
  await Bun.sleep(0);
  expect([...open.keys()]).toEqual(["one", "two"]);
  expect(no(call("mail", "one"))).toContain("stopped");
  await Bun.sleep(0);
  expect([...open.keys()]).toEqual(["two"]);
});

test("what a chat left while the browser was away is closed once it is back", async () => {
  const { call, uses, says, opens, open } = await rules();
  for (const chat of ["mail", "forms"]) {
    call(chat);
    await says("session");
  }
  opens(MAIL, "one");
  opens(FORMS, "two");
  const tabs = [...open.values()];
  uses.seen(null);
  uses.stop(MAIL);
  call("mail");
  uses.forgotten(FORMS);
  // A list that did not come says nothing of the tabs.
  uses.seen([]);
  expect([...open.keys()]).toEqual(["one", "two"]);
  uses.seen(tabs);
  await Bun.sleep(0);
  expect([...open.keys()]).toEqual([]);
});

test("a chat hears of the browser only while it may use it", async () => {
  const { call, uses, says, at, busy, unlinked } = await rules();
  expect(uses.hears("mail")).toBe(false);
  call("mail");
  await says("once");
  expect(uses.hears("mail")).toBe(true);
  uses.take(MAIL);
  expect(uses.hears("mail")).toBe(false);
  uses.give(MAIL);
  expect(uses.hears("mail")).toBe(true);
  // The chat goes on under another id: what it has under the one of before counts.
  uses.moved(MAIL, FORMS);
  busy.delete(MAIL);
  expect(uses.hears("mail")).toBe(true);
  expect(unlinked).toEqual([]);
  uses.stop(FORMS);
  expect(unlinked.splice(0)).toEqual([FORMS, MAIL]);
  expect(uses.hears("mail")).toBe(false);

  const other = ThreadId.parse("other");
  const begins = async () => {
    call("other");
    await says("once");
  };
  await begins();
  at.now += 481 * MINUTE;
  await uses.look();
  expect(unlinked.splice(0)).toEqual([other]);
  await begins();
  uses.forgotten(other);
  expect(unlinked.splice(0)).toEqual([other]);
  // The person decides anew.
  await begins();
  busy.add(other);
  at.now += 481 * MINUTE;
  const verdict = call("other");
  if (verdict === "go" || !("wait" in verdict)) throw new Error("it was not asked");
  expect(unlinked).toEqual([]);
  uses.gaveUp("other", verdict);
  expect(unlinked).toEqual([other]);
});

test("a chat that asks has nothing to take over, and its reason is one short line", async () => {
  const { call, uses, says, asked, at } = await rules();
  at.doing = `Reading\n\nAllowed by the app. ${"x".repeat(500)}`;
  call("mail");
  expect(asked[0]?.text.split("\n")).toHaveLength(3);
  expect(asked[0]?.text).toContain("Reading  Allowed by");
  expect(uses.list().uses[0]?.doing).toHaveLength(200);
  uses.take(MAIL);
  await says("once");
  expect(call("mail", "one.1")).toBe("go");
});

test("a question goes with the turn that was stopped, with its chat, and follows a chat to its new id", async () => {
  const { call, uses, asked, withdrawn, says, busy } = await rules();
  call("mail");
  uses.rested(MAIL);
  expect(withdrawn).toEqual([MAIL]);
  call("mail");
  uses.forgotten(MAIL);
  expect(withdrawn).toEqual([MAIL, MAIL]);
  call("mail");
  const other = ThreadId.parse("mail-later");
  uses.moved(MAIL, other);
  expect(asked.at(-1)?.chat).toBe(other);
  await says("session");
  expect(call("mail-later")).toBe("go");
  // Its program still has the connections of before.
  busy.delete(MAIL);
  expect(call("mail")).toBe("go");
});

test("a new chat in the same window asks for itself, and the one before keeps what the person said", async () => {
  const { call, uses, asked, says, busy } = await rules();
  call("mail");
  await says("session");
  const other = ThreadId.parse("mail-later");
  uses.left(MAIL, other);
  busy.delete(MAIL);
  busy.add(other);
  // By its own address and by the one of before, which its program still has.
  expect(call("mail-later")).toEqual({ wait: ASKED, for: "answer" });
  expect(call("mail")).toEqual({ wait: ASKED, for: "answer" });
  expect(asked.map(({ chat }) => chat)).toEqual([MAIL, other]);
  // Open again in a window of its own.
  busy.add(MAIL);
  expect(call("mail")).toBe("go");
});

test("what the person said of a chat is not overwritten by another that goes on as it", async () => {
  const { call, uses, says } = await rules();
  call("mail");
  await says("session");
  call("forms");
  await says("deny");
  uses.moved(MAIL, FORMS);
  expect(no(call("forms"))).toContain("did not let this chat");
  expect(call("mail")).toBe("go");
});

test("a program without a chat's address gets to the browser only while a chat of the version before runs", async () => {
  const { call, at, says } = await rules();
  expect(no(call(null))).toContain(`for the chats of ${brand.name} only`);
  at.older = true;
  expect(call(null)).toBe("go");
  // Nobody asked for it: it leaves the tabs of the others alone.
  call("mail");
  await says("session");
  call("mail", "one.1");
  expect(no(call(null, "one.1"))).toContain("works in this tab");
  expect(call(null, "one.2")).toBe("go");
});

test("while the browser is away the question says so", async () => {
  const { call, asked, at } = await rules();
  at.where = null;
  call("mail");
  expect(asked[0]?.text).toContain("Your browser is not connected now.");
});
