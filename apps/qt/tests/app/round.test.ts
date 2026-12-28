import { expect } from "bun:test";
import type { Desktop, Item, Which } from "./desktop";
import { saidOnServer } from "./line";
import { type Server, serverHas, until } from "./server";
import { world } from "./world";

/** The questions that wait, one at a time: what the web's `v2-question-round.spec.ts` checks, in the desktop app. */
const check = world({
  size: [1280, 800],
  server: {
    files: { "README.md": "# Read me\n", "plan.md": "# The plan\n\nWe ship on Friday.\n" },
  },
});

/** Its pictures are looked at in both: `OMP_TEST_LIGHT=1` for the other one. */
const THEME = process.env.OMP_TEST_LIGHT === undefined ? "dark" : "light";
const PILL: Which = { id: "asks-pill" };
const CHOICE = (label: string): Which => ({ id: "round-choice", name: new RegExp(`^${label}`) });
const FIELD: Which = { id: "round-field" };
const PLACE = (words: string): Which => ({ id: "round-place", text: words });
const HELD = (words: string | RegExp): Which => ({ id: "round-held", text: words });
const END = (words: string): Which => ({ id: "round-end", text: words });
/** A button of the round's window, by its words. */
const KEY = (words: string): Which => ({ kind: /Button|FootKey/, text: words });
const asksOf = (words: string): Which => ({ kind: "Rich", text: words });

interface Asked extends Record<string, unknown> {
  readonly id: string;
  readonly question: string;
}
/** The agent calls one of its tools: what it said. */
async function tool(app: Desktop, name: string, args: object): Promise<string> {
  const said = async (): Promise<string[]> =>
    (await app.all({ text: /tool said:/, in: await app.transcript() })).map(
      (one) => one.text ?? "",
    );
  const before = new Set(await said());
  await app.say(`call_tool ${name} ${JSON.stringify(args)}`);
  return until(
    `${name}'s answer`,
    async () => (await said()).find((words) => !before.has(words)),
    40_000,
  );
}
/** A thread of the chat in front, and what it asks there. */
async function asks(app: Desktop, title: string, questions: readonly Asked[]): Promise<string> {
  const opened = await tool(app, "thread_open", { title, kind: "task", text: "Work on it." });
  const id = /Opened thread ([a-z0-9]+)/.exec(opened)?.[1] ?? "";
  expect(id).not.toBe("");
  await tool(app, "thread_ask", {
    id,
    questions: questions.map((each) => ({ type: "decide", ...each })),
  });
  return id;
}
/** The answer reaches the chat, which has a choice's words from the question already (`had` times). */
const reaches = (server: Server, words: string, had = 0): Promise<boolean> =>
  until(`"${words}" in the chat`, () => saidOnServer(server, words) > had, 40_000);
/** A new chat, also after a check that failed with the round open. */
async function start(app: Desktop): Promise<void> {
  const open = async (): Promise<boolean> =>
    (await app.all({ id: "round-bar" })).length > 0 ||
    (await app.all({ kind: "PanelButton", text: "Questions" })).length > 0;
  for (let press = 0; press < 5 && (await open()); press++) {
    app.key("Escape");
    await Bun.sleep(400);
  }
  await app.newChat();
}
/** A question that just came takes no press for a moment. */
const come = async (app: Desktop, question: string): Promise<void> => {
  await app.one(asksOf(question));
  await Bun.sleep(350);
};
async function pictures(app: Desktop, name: string): Promise<void> {
  await app.settle();
  app.picture(`round-${name}-${THEME}`);
}

const VENUE: Asked = {
  id: "venue",
  header: "Venue",
  question: "Which venue do we book?",
  context:
    "Both are free that week. The harbour is **larger**, the garden cheaper.\n\n[The plan](plan.md) says when.",
  options: [
    { label: "The harbour", description: "200 seats, by the water" },
    { label: "The garden", description: "80 seats, in the old town" },
  ],
  recommended: 0,
};

if (serverHas("host.question-types")) {
  if (THEME === "light")
    check("the light theme", async ({ app }) => {
      await app.press({ kind: "ToolButton", name: "Light" });
      await app.settle();
    });

  check(
    "from the chat: a click marks an answer, Next gives it, it can be taken back, then it goes",
    async ({ app, server }) => {
      await start(app);
      expect(await app.all(PILL)).toEqual([]);
      await asks(app, "Summer party", [
        VENUE,
        {
          id: "food",
          question: "What do we eat?",
          options: [{ label: "Fish" }, { label: "Pasta" }, { label: "Soup" }],
          multi: true,
        },
        { id: "words", question: "What stands on the card?", type: "tell" },
      ]);
      await app.one({ ...PILL, name: "3 questions for you" });
      await pictures(app, "pill");
      const had = saidOnServer(server, "The garden");
      await app.press(PILL);
      await come(app, "Which venue do we book?");
      await app.one(PLACE("1 of 3"));
      await app.one({ kind: "Rich", text: /The harbour is larger/ });
      await pictures(app, "question");
      // Marked, and another one after it: nothing goes on by itself.
      await app.press(CHOICE("The harbour"));
      await app.press(CHOICE("The garden"));
      await pictures(app, "marked");
      await app.one(PLACE("1 of 3"));
      await app.press(KEY("Next"));
      await come(app, "What do we eat?");
      await app.one(HELD("The garden"));
      await pictures(app, "held");
      // Taken back, nothing of it goes.
      await app.press(KEY("Take back"));
      await come(app, "Which venue do we book?");
      await app.one(PLACE("1 of 3"));
      expect(saidOnServer(server, "The garden")).toBe(had);
      app.key("1", "Return");
      await come(app, "What do we eat?");
      await app.one(HELD("The harbour"));
      // With a note after all.
      await app.press(KEY("Take back"));
      await come(app, "Which venue do we book?");
      await app.press(KEY("Add a note"));
      await app.one(FIELD);
      app.type("With a boat");
      await pictures(app, "note");
      app.key("Return");
      await come(app, "What do we eat?");
      app.key("1", "3");
      await app.settle();
      await pictures(app, "several");
      app.key("Return");
      await come(app, "What stands on the card?");
      await app.one(HELD("Fish, Soup"));
      app.type("Come and dance");
      await pictures(app, "written");
      app.key("Return");
      await app.one(END("All done"));
      await Bun.sleep(600);
      app.picture(`round-end-${THEME}`);
      await app.one({ text: "3 questions, in under a minute" });
      app.key("Return");
      await app.gone(END("All done"));
      await app.gone(PILL);
      await reaches(server, "Come and dance");
      await reaches(server, "With a boat");
    },
    150_000,
  );

  check(
    "from Workbench: what it needs of you, a time to be asked again, and what you do yourself",
    async ({ app }) => {
      await start(app);
      const id = await asks(app, "New phone", [
        { id: "colour", question: "Which colour?", options: [{ label: "Blue" }, { label: "Red" }] },
        { id: "case", question: "Which case?", options: [{ label: "Hard" }, { label: "Soft" }] },
        { id: "plug", question: "Plug the old phone in.", type: "do" },
      ]);
      expect(id).not.toBe("");
      if ((await app.all({ id: "side-panel" })).length === 0)
        await app.press({ kind: /RailButton|ToolButton/, name: /^Workbench/, top: true });
      await app.one({ id: "answer-chat", name: "Answer 2 questions, 2 to decide" });
      await app.one({ id: "do-chat", text: "1 thing to do yourself" });
      await pictures(app, "workbench");
      await app.press({ id: "answer-chat" });
      await come(app, "Which colour?");
      await app.press({ kind: "QuestionMark" });
      await app.one({ kind: "AppMenuTitle", text: "What this needs of you" });
      await pictures(app, "types");
      app.key("Escape");
      await app.gone({ kind: "AppMenuTitle" });
      await app.press(KEY("Remind me"));
      await app.one({ kind: "AppMenuTitle", text: "Ask me again" });
      await pictures(app, "remind");
      await app.press({ text: "Another day" });
      await app.one({ kind: "Until", text: /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)$/, at: 0 });
      await pictures(app, "days");
      app.key("Escape");
      await Bun.sleep(300);
      if ((await app.all({ kind: "AppMenuTitle", text: "Ask me again" })).length === 0)
        await app.press(KEY("Remind me"));
      await app.press({ kind: "Until", text: "In a week" });
      await come(app, "Which case?");
      await app.one(HELD(/^Back on /));
      await app.press(KEY("Skip"));
      await app.one(END("All done"));
      await app.one({ text: /^1 comes back on / });
      await pictures(app, "end-to-do");
      await app.press(KEY("1 thing to do yourself ›"));
      await come(app, "Plug the old phone in.");
      app.key("Escape");
      await app.gone(PLACE("1 of 1"));
      await app.gone({ id: "answer-chat" });
      await app.one({ id: "do-chat" });
      // It is put away: it does not count, and the thread's card still has it.
      await app.gone(PILL);
    },
    150_000,
  );

  check(
    "its thread and a file it names open in its place, and answered there it is done",
    async ({ app }) => {
      await start(app);
      await asks(app, "Autumn party", [VENUE, { id: "day", question: "Which day?", options: [] }]);
      await app.press(PILL);
      await come(app, "Which venue do we book?");
      const line = await app.still({ kind: "Rich", text: /^The plan says when/ });
      await app.press({ ...line, seen: undefined, w: 40 } as Item);
      await app.one({ text: /We ship on Friday/ });
      await pictures(app, "file");
      await app.press({ kind: "PanelButton", text: "Questions" });
      await come(app, "Which venue do we book?");
      await app.press({ id: "round-from" });
      await app.one({ kind: "TextArea", name: "Write in the thread" });
      await app.one({ kind: "PanelButton", name: "Questions" });
      await app.one({ text: /Waiting on you · 2 questions/ });
      await pictures(app, "thread");
      await app.press({ says: /^The garden/, kind: "PickRow", at: 0 });
      app.wheel(await app.one({ text: "Which day?" }), 10);
      await app.settle();
      await app.press({ kind: /Button/, says: /^Send 1 answer/, at: 0 });
      await app.gone({ text: /Waiting on you · 2 questions/ }, 20_000);
      app.key("Escape");
      await come(app, "Which day?");
      await app.one(PLACE("1 of 1"));
      // Written, then left: it is there again.
      app.type("The third");
      await until("the words", async () => (await app.one(FIELD)).text === "The third");
      app.key("Escape", "Escape");
      await app.gone(FIELD);
      await app.press(PILL);
      await come(app, "Which day?");
      await until("the words again", async () => (await app.one(FIELD)).text === "The third");
      app.key("Return");
      await app.one(END("All done"));
      app.key("Escape");
    },
    150_000,
  );

  check(
    "from the dashboard, every chat's: two chats, one with omp's own question first",
    async ({ app, server }) => {
      await start(app);
      await asks(app, "Winter party", [
        { id: "music", question: "Which music?", options: [{ label: "Jazz" }, { label: "Rock" }] },
      ]);
      const had = saidOnServer(server, "Rock");
      await app.newChat();
      await app.say("ask_user");
      await app.one({ kind: "ChoiceRow", name: "Postgres" }, 20_000);
      app.key("ctrl+shift+d");
      await app.one({ ...PILL, name: "2 questions for you" }, 20_000);
      await pictures(app, "dashboard");
      await app.press(PILL);
      await app.one({ text: /waits for this$/ });
      await app.one(PLACE("1 of 2"));
      await pictures(app, "omp");
      // Its chat's Workbench has the same card, under the round.
      const place = await app.one({ id: "round-bar" });
      const inRound = async (which: Which): Promise<Item> => {
        const found = (await app.all(which)).find(
          ({ x, w }) => x >= place.x && x + w <= place.x + place.w + 60,
        );
        if (found === undefined) throw new Error("it is not in the round's window");
        return found;
      };
      await app.press(await inRound({ kind: "ChoiceRow", name: "Postgres" }));
      await app.press(await inRound({ kind: "CardButton", says: "Submit" }));
      await come(app, "Which music?");
      // Whose it is, by its chat and its thread.
      await app.one({ id: "round-from", text: / · Winter party$/ });
      await app.press(CHOICE("Rock"));
      await app.press(KEY("Send"));
      await app.one(END("All done"));
      await app.one({ text: "2 questions from 2 chats, in under a minute" });
      await app.press(KEY("Done"));
      await app.gone(PILL);
      await reaches(server, "Rock", had);
      app.key("alt+Left");
      await app.gone({ id: "dashboard" });
    },
    150_000,
  );

  check(
    "answered in another window meanwhile: the round goes on without it and says so",
    async ({ app }) => {
      await start(app);
      await asks(app, "Spring party", [
        { id: "month", question: "Which month?", options: [{ label: "April" }, { label: "May" }] },
        {
          id: "place",
          question: "Inside or outside?",
          options: [{ label: "Inside" }, { label: "Outside" }],
        },
      ]);
      // A window opens no other one while the round is over it.
      await app.second();
      await app.toFirst();
      await app.press(PILL);
      await come(app, "Which month?");
      await app.toSecond();
      app.key("ctrl+shift+d");
      await app.press(PILL);
      await come(app, "Which month?");
      app.key("1", "Return");
      await come(app, "Inside or outside?");
      app.key("Escape");
      await app.gone(PLACE("2 of 2"));
      await app.toFirst();
      await come(app, "Inside or outside?");
      await pictures(app, "elsewhere");
      await app.one(PLACE("1 of 1"));
      app.key("2", "Return");
      await app.one(END("All done"));
      app.key("Return");
      await app.closeSecond();
      await app.gone(PILL);
    },
    150_000,
  );

  check(
    "the server goes away in the middle and the app is closed: what was answered goes once both are back",
    async ({ app, server }) => {
      await start(app);
      await asks(app, "Night party", [
        { id: "hour", question: "At which hour?", options: [{ label: "Nine" }, { label: "Ten" }] },
        { id: "song", question: "Which last song?", options: [] },
        { id: "guest", question: "Who opens it?", options: [] },
      ]);
      await app.press(PILL);
      await come(app, "At which hour?");
      const had = saidOnServer(server, "Ten");
      await server.halt();
      app.key("2", "Return");
      await come(app, "Which last song?");
      app.type("The slow one");
      app.key("Return");
      await come(app, "Who opens it?");
      app.type("Half a na");
      // Closed inside the five seconds, with one held and one half written.
      app.key("alt+F4");
      await Bun.sleep(2_000);
      await app.quit();
      await app.start();
      await Bun.sleep(2_000);
      await server.run();
      // Both went: one is left. The chat gets the answers once all three are there.
      await app.one({ ...PILL, name: "1 question for you" }, 30_000);
      await app.press(PILL);
      await come(app, "Who opens it?");
      await until("the half name", async () => (await app.one(FIELD)).text === "Half a na");
      app.type("me");
      await app.one({ ...FIELD, text: "Half a name" });
      app.key("Return");
      await app.one(END("All done"));
      app.key("Return");
      await reaches(server, "Half a name");
      await reaches(server, "The slow one");
      await reaches(server, "Ten", had);
    },
    200_000,
  );

  check(
    "a long question fits a small window: its reason is cut, its keys stay",
    async ({ app }) => {
      await start(app);
      const lines = Array.from(
        { length: 30 },
        (_, at) => `- Point ${at + 1} of what speaks for one and against another`,
      );
      await asks(
        app,
        "A thread with a rather long name that has no room beside its chat in a small window",
        [
          {
            id: "long",
            question:
              "Which of these do we take, now that all of them have been looked at twice and none is without a fault?",
            context: lines.join("\n"),
            options: Array.from({ length: 6 }, (_, at) => ({
              label: `Choice ${at + 1} with a name that is longer than most`,
              description:
                "What it costs, how long it takes, who does it and what is lost with it, said in one line that has to wrap",
            })),
            recommended: 5,
          },
          {
            id: "next",
            question: "And then?",
            options: [{ label: "Go on" }, { label: "Stop" }],
            recommended: 0,
            after: "2h",
            undo: "say so, and it is put back as it was",
          },
        ],
      );
      await app.press(PILL);
      await come(
        app,
        "Which of these do we take, now that all of them have been looked at twice and none is without a fault?",
      );
      await pictures(app, "long");
      expect(await app.misfits()).toEqual([]);
      await app.resize(640, 420);
      expect(await app.misfits()).toEqual([]);
      await pictures(app, "long-small");
      await app.press(KEY("At the end"));
      await come(app, "And then?");
      expect(await app.misfits()).toEqual([]);
      await pictures(app, "clock-small");
      await app.press(KEY("Skip"));
      await come(
        app,
        "Which of these do we take, now that all of them have been looked at twice and none is without a fault?",
      );
      await app.press(KEY("Skip"));
      await app.one(END("All done"));
      await Bun.sleep(3_600);
      expect(await app.misfits()).toEqual([]);
      await pictures(app, "end-small");
      app.key("Return");
      await app.resize(...app.size);
    },
    150_000,
  );
}
