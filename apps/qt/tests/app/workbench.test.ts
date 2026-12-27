import { expect } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Desktop, Item, Which } from "./desktop";
import { chatFiles, menuOf, saidOnServer, writtenOnServer } from "./line";
import { serverHas, until } from "./server";
import { world } from "./world";

/** The Workbench as the owner uses it all day: what the web's `v2-workbench.spec.ts` checks, in the desktop app. */
const check = world({ size: [1600, 900] });

const PANEL: Which = { id: "side-panel" };
const BOX: Which = { kind: "TextArea", name: "Message the Workbench" };
const REPLY: Which = { kind: "TextArea", name: "Write in the thread" };
const ANSWER: Which = { kind: "AnswerBox", name: /^Your answer/ };
const BACK: Which = { kind: "PanelButton", name: "Threads" };
const rail = (name: string): Which => ({
  kind: /RailButton|ToolButton/,
  name: new RegExp(`^${name}`),
  top: true,
});
const row = (title: string): Which => ({ kind: "ThreadRow", name: new RegExp(`^${title},`) });
const there = async (app: Desktop, which: Which): Promise<boolean> =>
  (await app.all(which)).length > 0;

/** The Workbench, its list in front. */
async function list(app: Desktop): Promise<Item> {
  if (!(await there(app, PANEL)) || !(await there(app, { ...PANEL })))
    await app.press(rail("Workbench"));
  if (await there(app, REPLY)) await app.press(BACK);
  await app.one(BOX);
  return app.one(PANEL);
}
/** The server wants what each question needs of the person (`type`). */
const SORTS = serverHas("host.question-types");
interface Asked extends Record<string, unknown> {
  readonly id: string;
  readonly question: string;
}
/** The agent asks in a thread; a question with no type of its own is one to decide. */
const ask = (app: Desktop, id: string, questions: readonly Asked[]): Promise<string> =>
  tool(app, "thread_ask", {
    id,
    questions: SORTS ? questions.map((each) => ({ type: "decide", ...each })) : questions,
  });
/** The agent calls one of its tools: what it said. */
async function tool(app: Desktop, name: string, args: object): Promise<string> {
  const said = async (): Promise<string[]> =>
    (await app.all({ text: /tool said:/, in: await app.transcript() })).map(
      (one) => one.text ?? "",
    );
  // By its words, not by how many there are: a long call sends the earlier answers out of the view.
  const before = new Set(await said());
  await app.say(`call_tool ${name} ${JSON.stringify(args)}`);
  return until(
    `${name}'s answer`,
    async () => (await said()).find((words) => !before.has(words)),
    40_000,
  );
}

/** What stands on the dashboard, not in the list or the panel beside it. */
const onDashboard = async (app: Desktop, which: Which): Promise<Which> => ({
  ...which,
  in: await app.one({ id: "dashboard" }),
});
/** Scrolls the dashboard down to it. */
async function reachOnDashboard(app: Desktop, which: Which): Promise<void> {
  await until(
    `${JSON.stringify(which)} in view`,
    async () => {
      if ((await app.all(await onDashboard(app, which))).length > 0) return true;
      app.wheel(await app.one({ id: "dashboard" }), 4);
      await app.settle();
      return false;
    },
    20_000,
  );
}

let asked = "";
check(
  "the agent opens a thread and asks in it: the button counts it, you answer there, the chat gets it",
  async ({ app, server }) => {
    await app.newChat();
    const opened = await tool(app, "thread_open", {
      title: "Slow new chat",
      kind: "bug",
      text: "It takes long to list",
    });
    asked = /Opened thread ([a-z0-9]+)/.exec(opened)?.[1] ?? "";
    expect(asked).not.toBe("");
    await ask(app, asked, [
      {
        id: "order",
        header: "Order",
        question: "Build it before or after?",
        options: [{ label: "Before" }, { label: "After" }],
        recommended: 1,
      },
      { id: "change", question: "Anything to change?" },
    ]);
    await app.one({ name: /^Workbench, 1 waiting/ });
    await list(app);
    await app.press(row("Slow new chat"));
    await app.one({ text: /It takes long to list/, in: await app.one(PANEL) });
    await app.one({ text: /Waiting on you · 2 questions/ });
    await app.press({ says: /^After/, in: await app.one(PANEL), at: 0 });
    await app.press({ ...ANSWER, at: 0 });
    app.type("Keep it small");
    await app.press({ kind: /Button/, says: /^Send/, in: await app.one(PANEL), at: 0 });
    await app.gone({ text: /Waiting on you ·/ }, 20_000);
    await until("the answer in the chat", () => saidOnServer(server, "Keep it small") > 0, 40_000);
    await app.gone({ name: /^Workbench, 1 waiting/ });
  },
  120_000,
);

if (serverHas("host.question-clocks"))
  check(
    "a question says when it goes ahead and with what: you have it wait, and one nobody answered says how to take it back",
    async ({ app, server }) => {
      const opened = await tool(app, "thread_open", {
        title: "Which colour",
        kind: "task",
        text: "Two choices.",
      });
      const id = /Opened thread ([a-z0-9]+)/.exec(opened)?.[1] ?? "";
      const choice = (name: string, undo: string): Asked => ({
        id: name,
        question: `The ${name}?`,
        options: [{ label: "Blue" }, { label: "Red" }],
        recommended: 0,
        after: "2h",
        undo,
      });
      await ask(app, id, [choice("door", "paint it again"), choice("gate", "take the sheet off")]);
      const kept = join(server.root, "data/threads/question-clocks.json");
      const clocks = (): { question: string; at: number }[] =>
        JSON.parse(readFileSync(kept, "utf8"));

      // The dashboard says it beside the chat and the time asked.
      app.key("ctrl+shift+d");
      await reachOnDashboard(app, { id: "waiting-question", name: /goes ahead .* · now · / });
      await app.settle();
      app.picture("question-goes-ahead-dashboard");
      app.key("alt+Left");

      await list(app);
      await app.press(row("Which colour"));
      const entries = async (): Promise<Item> => app.one({ id: "thread-entries" });
      await app.one({ text: /Goes ahead with “Blue” .*To take it back: paint it again/ }, 10_000);
      await app.settle();
      app.picture("question-goes-ahead");
      const wait: Which = { name: "Wait for me", kind: "AppButton" };
      expect((await app.all(wait)).length).toBe(2);
      await app.press(((await app.all(wait))[0] as Item) ?? wait);
      await until("its line gone", async () => (await app.all(wait)).length === 1, 1_000);
      await until("one clock on the server", () => clocks().length === 1, 10_000);
      const left = clocks()[0]?.question ?? "";
      expect(left).toBe("gate");

      // Its time comes while the server is away.
      await server.halt();
      writeFileSync(kept, JSON.stringify(clocks().map((one) => ({ ...one, at: Date.now() - 1 }))));
      await server.run();
      await app.gone(wait, 60_000);
      await app.one({ text: /To take it back: take the sheet off/, in: await entries() }, 20_000);
      await app.settle();
      app.picture("question-went-ahead");
      // The other still waits for its answer.
      expect((await app.all({ text: "The door?", in: await entries() })).length).toBe(1);
      await tool(app, "thread_state", { id, state: "closed" });
    },
    120_000,
  );

check(
  "a thread reads in the order it was written: what you write after a question that waits is the last, and a line leads back to the question",
  async ({ app }) => {
    const lines = (count: number, of: string): string =>
      Array.from({ length: count }, (_, at) => `Line ${at + 1} of ${of}.`).join("\n\n");
    const opened = await tool(app, "thread_open", {
      title: "New config",
      kind: "task",
      text: "First words.",
    });
    const id = /Opened thread ([a-z0-9]+)/.exec(opened)?.[1] ?? "";
    await tool(app, "thread_update", { id, text: lines(30, "what to know") });
    // Its card is taller than the view.
    await ask(app, id, [{ id: "opens", question: "Does it open now?", context: lines(30, "why") }]);

    await list(app);
    await app.press(row("New config"));
    const seen = async (text: RegExp): Promise<Item[]> =>
      app.all({ text, in: await app.one({ id: "thread-entries" }) });
    const shows = (text: RegExp): Promise<Item | undefined> =>
      until(String(text), async () => (await seen(text))[0], 3_000);
    const waits: Which = { kind: "BoxPill", says: "1 question waits for you" };
    // It opens at the words not read yet, the question far below, and the line over the box leads there.
    await shows(/First words/);
    expect(await seen(/Waiting on you · 1 question/)).toEqual([]);
    await app.press(waits);
    await shows(/Waiting on you · 1 question/);
    await app.gone(waits);
    app.wheel(await app.one({ id: "thread-entries" }), 200);
    const question = await shows(/Does it open now/);
    expect((await seen(/Line 30 of why/))[0]?.y).toBeLessThan(question?.y ?? 0);

    // What you write goes under the question that still waits, and what the chat posts next under that.
    await app.press(REPLY);
    app.type("Trying it now");
    app.key("Return");
    const mine = await shows(/Trying it now/);
    await app.settle();
    expect(await seen(/Trying it now/)).toHaveLength(1);
    expect((await seen(/Does it open now/))[0]?.y).toBeLessThan(mine?.y ?? 0);
    await tool(app, "thread_update", { id, text: lines(30, "news") });
    await shows(/Line 30 of news/);
    await app.press(waits);
    await shows(/Waiting on you · 1 question/);
    await app.gone(waits);

    // All read by now: it opens where it was left, and at its end once it was left there.
    await app.press(BACK);
    await app.press(row("New config"));
    await shows(/Waiting on you · 1 question/);
    expect(await seen(/Line 30 of news/)).toEqual([]);
    app.wheel(await app.one({ id: "thread-entries" }), 200);
    await shows(/Line 30 of news/);
    await app.settle();
    await app.press(BACK);
    await app.press(row("New config"));
    await shows(/Line 30 of news/);
    await app.one(waits);
  },
  120_000,
);

check(
  "what you write in the box opens a thread at once, and what you write in it stands there at once",
  async ({ app, server }) => {
    await list(app);
    await app.press(BOX);
    app.type("When is the job app done");
    app.key("Return");
    await app.one({ text: "When is the job app done", in: await app.one(PANEL) }, 2_000);
    await app.one(REPLY, 20_000);
    for (const words of ["a first reply", "and a second one"]) {
      await app.press(REPLY);
      app.type(words);
      app.key("Return");
      await app.one({ text: words, in: await app.one(PANEL) }, 2_000);
      expect((await app.one(REPLY)).text).toBe("");
      await until("it on the server", () => writtenOnServer(server, words) === 1, 20_000);
    }
  },
  90_000,
);

check(
  "a row pins, renames, sorts and closes its thread without opening it",
  async ({ app }) => {
    const inRow = async (name: string | RegExp): Promise<Which> => {
      const place = await app.still(row("Slow new chat"));
      app.move(place.x + 60, place.y + 10);
      return { name, in: await app.one(row("Slow new chat")) };
    };
    await list(app);
    await app.press(await inRow("Pin to the top"));
    await app.one({ kind: "ThreadRow", name: /^Slow new chat, .*pinned/ });
    await app.press(await inRow("Unpin"));
    await app.gone({ kind: "ThreadRow", name: /^Slow new chat, .*pinned/ });

    await app.press(await inRow("Rename"));
    const field: Which = { name: "Thread name", kind: /TextField|TextInput|AppField/ };
    await until("the name's field", async () => (await app.all(field))[0]?.focus === true);
    app.key("ctrl+a");
    app.type("Not this");
    app.key("Escape");
    await app.one(row("Slow new chat"));
    await app.press(await inRow("Rename"));
    await until("the name's field", async () => (await app.all(field))[0]?.focus === true);
    app.key("ctrl+a");
    app.type("Slow list of chats");
    app.key("Return");
    await app.one(row("Slow list of chats"));

    const renamed = await app.still(row("Slow list of chats"));
    app.move(renamed.x + 60, renamed.y + 10);
    await app.press({ name: "Close", in: await app.one(row("Slow list of chats")) });
    await app.gone(row("Slow list of chats"));
    await app.press({ text: /^Closed/, in: await app.one(PANEL), at: 0 });
    await app.one(row("Slow list of chats"));
    await app.press(row("Slow list of chats"));
    await app.press({ says: "Reopen", in: await app.one(PANEL), at: 0 });
    await app.one({ says: /^Close(?: thread)?$/, in: await app.one(PANEL) });
    await list(app);
    await app.press({ text: /^Open \d/, in: await app.one(PANEL), at: 0 });
    await app.one(row("Slow list of chats"));
  },
  120_000,
);

check(
  "search finds a thread by the words in it, and by its kind",
  async ({ app }) => {
    await list(app);
    await app.press({ name: "Search threads" });
    app.type("takes long");
    await app.gone(row("When is the job app done"));
    await app.one(row("Slow list of chats"));
    app.key("ctrl+a");
    app.type("kind:bug");
    await app.gone(row("When is the job app done"));
    await app.one(row("Slow list of chats"));
    app.key("ctrl+a", "BackSpace");
    await app.one(row("When is the job app done"));
  },
  60_000,
);

check(
  "its keys: arrows go through the threads, Enter opens one, r replies, Escape goes back, Alt+N begins one",
  async ({ app }) => {
    await app.press(rail("Workbench"));
    await app.gone(PANEL);
    app.key("alt+w");
    await app.one(PANEL);
    await app.settle();
    app.key("Down");
    app.key("Return");
    await app.one(REPLY);
    app.key("r");
    await until("the reply's box", async () => (await app.one(REPLY)).focus === true);
    expect((await app.one(REPLY)).text).toBe("");
    app.key("Escape");
    app.key("Escape");
    await app.one(BOX);
    app.key("alt+n");
    await app.one({ name: "Title" });
    app.key("Escape");
    await app.gone({ name: "Title" });
  },
  60_000,
);

check(
  "a question waits in the dashboard's Workbench under its chat, and its answer there reaches the chat",
  async ({ app, server }) => {
    await app.press(await app.box());
    await ask(app, asked, [{ id: "again", header: "Again", question: "One more thing?" }]);
    app.key("ctrl+shift+d");
    const area: Which = { id: "dashboard" };
    await app.one(area);
    await app.press({ text: "Workbench", kind: "Label", in: await app.one(area), at: 0 });
    await app.press({ kind: "ThreadRow", name: /^Slow list of chats,/, in: await app.one(area) });
    await app.one({ text: /Waiting on you · 1 question/ });
    await app.press(ANSWER);
    app.type("Nothing else");
    await app.press({ kind: /Button/, says: /^Send/, in: await app.one(area), at: 0 });
    await until("the answer in the chat", () => saidOnServer(server, "Nothing else") > 0, 40_000);
    app.key("alt+Left");
    await app.gone(area);
  },
  90_000,
);

check(
  "what waits in the threads stands on the dashboard by what it needs of you, and moves as you say it needs something else",
  async ({ app }) => {
    if (!SORTS) return;
    await app.newChat();
    const opened = await tool(app, "thread_open", {
      title: "Release week",
      kind: "task",
      text: "What is left before it",
    });
    const id = /Opened thread ([a-z0-9]+)/.exec(opened)?.[1] ?? "";
    await ask(app, id, [
      {
        id: "day",
        header: "Day",
        question: "Which day should it go out?",
        options: [{ label: "Saturday" }, { label: "Monday" }],
      },
      { id: "cable", question: "Plug the test phone in and unlock it.", type: "do" },
    ]);
    await list(app);
    const waits = (words: string): Which => ({
      kind: "ThreadRow",
      name: new RegExp(`^Release week, .*waiting on you: ${words}(?:,|$)`),
    });
    const inPanel = async (which: Which): Promise<Which> => ({
      ...which,
      in: await app.one(PANEL),
    });
    await app.one(await inPanel(waits("1 question, 1 to do yourself")));
    app.picture("question-types-row");
    const mark = (name: string): Which => ({ kind: "QuestionMark", text: name });

    // The dashboard: each under its own name, with where it was asked.
    app.key("ctrl+shift+d");
    const question = (words: string): Which => ({
      id: "waiting-question",
      name: new RegExp(`^${words}`),
    });
    const area = (which: Which): Promise<Which> => onDashboard(app, which);
    const reach = (which: Which): Promise<void> => reachOnDashboard(app, which);
    await reach(question("Plug the test phone in"));
    await app.one(
      await area({ ...question("Plug the test phone in"), name: /now · .*Release week$/ }),
    );
    await reach(mark("Do yourself"));
    app.wheel(await app.one({ id: "dashboard" }), 4);
    await app.settle();
    app.picture("question-types-dashboard");
    await app.press(await area(mark("Do yourself")));
    await app.one({ text: "What this needs of you", kind: "AppMenuTitle" });
    app.picture("question-types-menu");
    await app.press({ kind: "AppMenuItem", text: "Decide" });
    await app.gone(await area(mark("Do yourself")));

    // A click opens the thread at what it asks.
    await reach(question("Which day should it go out"));
    await app.press(await area(question("Which day should it go out")));
    const card = async (): Promise<Which> => ({ in: await app.one({ id: "thread-entries" }) });
    await app.one({ ...(await card()), text: /Waiting on you · 2 questions/ });
    await until(
      "both marks",
      async () => (await app.all({ ...(await card()), ...mark("Decide") })).length === 2,
    );
    app.picture("question-types-card");
    // In a thread that goes on long after its question too, where it would open at its end.
    await reach(question("Does it open now"));
    await app.press(await area(question("Does it open now")));
    await app.one({ ...(await card()), text: /Waiting on you · 1 question/ });
    expect(await app.all({ ...(await card()), text: /Line 30 of news/ })).toEqual([]);
    await reach(question("Which day should it go out"));
    await app.press(await area(question("Which day should it go out")));
    await app.one({ ...(await card()), text: /Waiting on you · 2 questions/ });
    await app.one(await area(waits("2 questions")));
    await app.resize(760, 900);
    app.picture("question-types-card-narrow");
    await reach(question("Plug the test phone in"));
    app.wheel(await app.one({ id: "dashboard" }), 4);
    await app.settle();
    app.picture("question-types-dashboard-narrow");
    app.key("alt+Left");
    await app.gone({ id: "dashboard" });
    await app.resize(1600, 900);
    await list(app);
    await app.one(await inPanel(waits("2 questions")));
  },
  150_000,
);

check(
  "a thread's kind is changed from its row, whose menu stays while the pointer goes down it",
  async ({ app }) => {
    await app.newChat();
    await tool(app, "thread_open", { title: "Rows with a kind", kind: "bug", text: "It is one" });
    await list(app);
    const kind = { name: /^Kind of Rows with a kind/ };
    const pointAt = async (): Promise<void> => {
      const at = await app.still(row("Rows with a kind"));
      app.move(at.x + at.w / 2, at.y + at.h / 2);
    };
    await pointAt();
    await app.press(kind);
    const feature = await app.one({ kind: "AppMenuItem", text: "Feature" });
    await app.settle();
    await app.press(feature);
    await pointAt();
    await app.one({ name: "Kind of Rows with a kind: Feature" });
    // omp is told of it, and its answer puts the chat first in the list once more.
    await app.one({ kind: "Rich", text: "pong", in: await app.transcript() }, 30_000);
  },
  60_000,
);

check(
  "a thread two chats share stands in both Workbenches with the other's name, and is one chat's again when it is taken off",
  async ({ app, server }) => {
    if (!serverHas("host.threads-shared")) return;
    const [ours, theirs] = ["Ship the release", "Measure the speed"];
    const chat = async (name: string): Promise<void> => {
      const its: Which = { kind: "ChatListRow", name: new RegExp(`^${name}`) };
      const open = async (): Promise<boolean> => (await app.all(its))[0]?.selected === true;
      await app.press(its);
      await app.settle(2_000);
      // The rows change places as the chats answer: the press may have met another one.
      if (!(await open())) await app.press(its);
      await until(name, open);
      await app.settle();
      await list(app);
    };
    // The fake model gives every chat the same title: each gets the name it is known by here.
    const begin = async (name: string): Promise<void> => {
      await app.newChat();
      await app.say(name);
      // Its row stands where it stays once its answer is there, and keeps a name given after the model's title.
      await app.one({ kind: "Rich", text: "pong", in: await app.transcript() }, 30_000);
      const own = (): Promise<Item> =>
        until(
          "its row",
          async () =>
            (await app.all({ kind: "ChatListRow", name: /^Fake chat title marker/ })).find(
              (each) => each.selected,
            ),
          30_000,
        );
      await own();
      await app.settle();
      const { x, y, w, h } = await own();
      const there = { x: x - 1, y: y - 1, w: w + 2, h: h + 2 };
      await menuOf(app, { kind: "ChatListRow", in: there });
      await app.press({ says: "Rename", top: true });
      const field: Which = { name: "Rename", kind: /Field|TextInput/ };
      await until("its field", async () => (await app.all(field))[0]?.focus === true);
      app.key("ctrl+a");
      app.type(name);
      app.key("Return");
      await app.one({ kind: "ChatListRow", name: new RegExp(`^${name}`) }, 30_000);
    };
    await begin(ours);
    const opened = await tool(app, "thread_open", {
      title: "Release day",
      kind: "task",
      text: "Numbers and notes",
    });
    const id = /Opened thread ([a-z0-9]+)/.exec(opened)?.[1] ?? "";
    await begin(theirs);
    await list(app);
    await app.gone(row("Release day"));

    // Shared from the thread's head, with a chat found by a word of its name.
    await chat(ours);
    await app.press(row("Release day"));
    const panel = (): Promise<Item> => app.one(PANEL);
    await app.press({ name: "Share with a chat", in: await panel() });
    await app.one({ name: "Chat", kind: "AppField" });
    app.type("measure");
    await app.gone({ text: "Reading the chats…" });
    app.key("Return");
    await app.one({ name: `Stop sharing with ${theirs}`, in: await panel() });
    await app.one({ text: /Shared with the chat/, in: await panel() });
    app.picture("shared-thread");

    // The other chat has it, by both names, and posts in it.
    await chat(theirs);
    await app.one({
      kind: "ThreadRow",
      name: new RegExp(`^Release day, Open.*shared with ${ours}`),
    });
    app.picture("shared-list");
    await app.press(row("Release day"));
    await app.one({ name: "Stop sharing with this chat", in: await panel() });
    await tool(app, "thread_update", { id, text: "It opens in 0.8 s now" });
    await app.one({ text: /It opens in 0.8 s now/, in: await panel() });
    expect((await app.all({ text: "This chat", in: await panel() })).length).toBeGreaterThan(1);
    await app.one({ text: ours, in: await panel(), at: 0 });

    // One its agent shares itself comes to the first chat, and what is taken off there goes.
    const line = (text: string, has: string): string =>
      text.split("\n").find((one) => one.includes(has)) ?? "";
    const first = chatFiles(server).find(({ text }) => line(text, '"role":"user"').includes(ours));
    const known = /"id":"([^"]+)"/.exec(line(first?.text ?? "", '"type":"session"'))?.[1];
    expect(known).toBeDefined();
    await tool(app, "thread_open", {
      title: "Speed notes",
      kind: "task",
      text: "What was measured",
      share_with: known,
    });
    await chat(ours);
    await app.press({
      kind: "ThreadRow",
      name: new RegExp(`^Speed notes, .*shared with ${theirs}`),
    });
    await app.press({ name: "Stop sharing with this chat", in: await panel() });
    await app.press(BACK);
    await app.gone(row("Speed notes"));
    await app.press(row("Release day"));
    await app.press({ name: `Stop sharing with ${theirs}`, in: await panel() });
    await app.one({ text: /No longer shared with the chat/, in: await panel() });
    await chat(theirs);
    if (await there(app, REPLY)) await app.press(BACK);
    await app.gone(row("Release day"));
    await app.one(row("Speed notes"));
  },
  150_000,
);

/** The chips over a box's text: its pictures and files. */
const HELD: Which = { name: "Attachments" };
/** A file's chip in the box; the chat's folder numbers a name it has already ("README (1).md"). */
const README: Which = { name: /^Remove README/ };

check(
  "a file and a picture go with a message from Workbench's box, and stand in its thread and in the chat's folder",
  async ({ app, server }) => {
    if (!serverHas("host.chat-folder")) return;
    await list(app);
    await app.press(BOX);
    app.copyFile(`${server.folder}/README.md`);
    app.key("ctrl+v");
    const panel = async (): Promise<Item> => app.one(PANEL);
    await app.one({ ...README, in: await panel() });
    await app.copyPicture(server.root);
    app.key("ctrl+v");
    await app.one({ name: /^Remove Image 1/, in: await panel() }, 20_000);
    app.type("Look at both of these");
    app.key("Return");
    // The thread it opens is on the screen, with both in it.
    await app.one(REPLY);
    await app.gone(HELD);
    await app.one({ name: "Open README.md", in: await panel() });
    await app.one({ name: "Open image 1 of 1 full size", in: await panel() }, 20_000);
    const kept = spawnSync("find", [server.root, "-path", "*local*", "-name", "README*.md"], {
      encoding: "utf8",
    }).stdout;
    expect(kept.trim().split("\n")).toHaveLength(1);
    // A press on its chip opens it over the chat, with Download in the viewer's head.
    await app.press({ name: "Open README.md", in: await panel() });
    await app.one({ text: /^Read me$/ });
    await app.one({ name: "Download" });
    app.key("Escape");
    await app.gone({ name: "Close the file" });
    // The thread's own box: a file alone, taken out once and put in again.
    await app.press(REPLY);
    app.copyFile(`${server.folder}/README.md`);
    app.key("ctrl+v");
    // Its cross moves as the folder gives the name another number, and once more as it is up and shows its size.
    await app.one({ text: /^\d+ B$/, in: await app.one(HELD) });
    await app.press({ name: /^Remove README \(1\)/, in: await panel() });
    await app.gone(HELD);
    await app.press(REPLY);
    app.key("ctrl+v");
    await app.one({ text: /^\d+ B$/, in: await app.one(HELD) });
    // The app killed, the file is in the thread's box all the same.
    await Bun.sleep(1_000);
    await app.quit("SIGKILL");
    await app.start();
    await list(app);
    await app.press(row("Look at both of these"));
    await app.one({ ...README, in: await panel() });
    await app.press(REPLY);
    app.key("Return");
    await app.gone(HELD);
    await until(
      "the reply's file",
      async () => (await app.all({ name: /^Open README/, in: await panel() })).length === 2,
    );
    app.picture("thread-files");
    await app.press(BACK);
    await app.one(row("Look at both of these"));
    await app.one({ kind: "Label", text: /^README/, in: await panel() });
  },
  90_000,
);

check(
  "a file alone opens a thread named after it",
  async ({ app, server }) => {
    if (!serverHas("host.chat-folder")) return;
    await list(app);
    await app.press(BOX);
    app.copyFile(`${server.folder}/README.md`);
    app.key("ctrl+v");
    await app.one({ ...README, in: await app.one(PANEL) });
    app.key("Return");
    await app.one(REPLY);
    await app.press(BACK);
    await app.one({ kind: "ThreadRow", name: /^README/ });
  },
  60_000,
);
