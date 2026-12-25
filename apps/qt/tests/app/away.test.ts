import { afterAll, beforeAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Desktop, type Item, keep, type Which } from "./desktop";
import { boxOf, first } from "./features";
import { NAME_AT } from "./front";
import { chatFiles, chatRow, close, type OverLine, overLine, saidOnServer, USUAL } from "./line";
import { PATIENCE, type Server, until } from "./server";

/**
 * What is pressed and written while the line is away, or in the middle of something else, is neither lost nor done to
 * another chat, and a window that closed is gone. Each of these went wrong, and none showed on a good line (Dec 23).
 */
let world: OverLine | undefined;
beforeAll(async () => {
  world = await overLine("none");
}, 240_000);
afterAll(async () => {
  if (world !== undefined) await close(world);
}, 60_000);

const check = (name: string, run: (world: OverLine) => Promise<void>, withinMs = 120_000): void => {
  test(
    name,
    async () => {
      if (world === undefined) throw new Error("the app did not open");
      const { app, line } = world;
      if (app.ended !== undefined) await app.start();
      const before = app.complaints().length;
      try {
        await run(world);
        expect(app.complaints().slice(before)).toEqual([]);
      } catch (failure) {
        await keep(app, name).catch(() => undefined);
        throw failure;
      } finally {
        line.recover();
        line.become(USUAL);
      }
    },
    withinMs * PATIENCE,
  );
};

const OFF = { name: /Connection: (?:Reconnecting|Disconnected)/ };
const CONNECTED = { name: /Connection: Connected/ };
const BOXES = { name: "Message", kind: "TextArea" };

/** The line goes: what was open over it breaks, and nothing new gets through. */
async function away({ app, line }: OverLine): Promise<void> {
  line.die();
  line.cut();
  await app.one(OFF, 40_000);
}
async function back({ app, line }: OverLine): Promise<void> {
  line.recover();
  await app.one(CONNECTED, 60_000);
}
/** Writes in the message box of the window you are in, and Enter. */
async function send(app: Desktop, words: string): Promise<void> {
  await write(app, words);
  app.key("Return");
}
async function write(app: Desktop, words: string): Promise<void> {
  await app.press(await boxOf(app));
  app.type(words);
  await until(`"${words}" in the box`, async () => ((await boxOf(app)).text ?? "").endsWith(words));
}
async function open(app: Desktop, name: string, words: string): Promise<void> {
  // The chats of the checks before stand over the old ones: it may be further down.
  const list = await app.one({ id: "chat-list" });
  await until(`${name} in the list`, async () => {
    if ((await app.all(chatRow(name))).length > 0) return true;
    app.wheel(list, 1);
    await app.settle();
    return false;
  });
  await app.press(chatRow(name));
  app.wheel(list, -30);
  await app.one({ kind: "Rich", text: words }, 20_000);
}
async function emptyBox(app: Desktop): Promise<void> {
  await app.press(await boxOf(app));
  app.key("ctrl+a", "BackSpace");
  await until("an empty box", async () => (await boxOf(app)).text === "");
}
const leftBox = async (app: Desktop): Promise<Item | undefined> =>
  (await app.all(BOXES)).sort((a, b) => a.x - b.x)[0];

/** How many connections the app has to the server's address. */
function links(server: Server): number {
  const hex = NAME_AT.split(".").map((part) => Number(part).toString(16).padStart(2, "0"));
  const far =
    `${hex.reverse().join("")}:${server.door.toString(16).padStart(4, "0")}`.toUpperCase();
  return readFileSync("/proc/net/tcp", "utf8")
    .split("\n")
    .map((line) => line.trim().split(/\s+/))
    .filter((parts) => parts[2] === far && parts[3] === "01").length;
}

check("a step opened as the line goes shows its text once it is back", async (world) => {
  const { app, server, line } = world;
  const agents = join(server.root, "workspace/.omp/agents");
  mkdirSync(agents, { recursive: true });
  writeFileSync(
    join(agents, "fgprobe.md"),
    "---\nname: fgprobe\ndescription: Runs one step.\nblocking: true\n---\nDo the assignment.\n",
  );
  await first(app);
  await app.newChat();
  await send(app, "spawn_foreground_intent 1");
  await app.one({ text: /tool said: intent-child-done/ }, 60_000);
  await app.settle();
  // The app has not noticed yet: it asks for the step over a line that takes it nowhere.
  line.die();
  await app.press({ kind: "Head", name: /^task / });
  await app.one({ text: "Reading…" });
  line.cut();
  await app.one(OFF, 40_000);
  await back(world);
  await app.one({ name: /^Open the agent IntentProbe/ }, 20_000);
});

check("a command typed while the line is away runs once it is back", async (world) => {
  const { app } = world;
  await first(app);
  await away(world);
  await send(app, "!echo it ran at last");
  await Bun.sleep(1_000);
  await back(world);
  await app.one({ text: /^it ran at last$/ }, 40_000);
});

check(
  "Edit pressed while the line is away gives the message back once it is there",
  async (world) => {
    const { app } = world;
    await open(app, "Seeded chat 30", "Seeded chat 30");
    await app.one(CONNECTED, 20_000);
    await app.settle();
    // The button is there with the pointer over the message, once the chat is open.
    const said = await app.still({ kind: "Rich", text: "Seeded chat 30" });
    app.move(said.x + said.w / 2, said.y + said.h / 2);
    await app.one({ name: "Edit this message", at: -1 }, 20_000);
    await away(world);
    await app.press({ name: "Edit this message", at: -1 });
    await Bun.sleep(1_000);
    await back(world);
    await until(
      "the message in the box",
      async () => (await boxOf(app)).text === "Seeded chat 30",
      40_000,
    );
    await emptyBox(app);
  },
);

interface Order {
  readonly also: string;
  /** Goes to the chat they are written in. */
  into(app: Desktop): Promise<void>;
  meanwhile?(app: Desktop): Promise<void>;
}
const NONE_SHOWN = { kind: "Rich", text: /the (?:first|second|third) of three$/ };
const ORDERS: readonly Order[] = [
  { also: "", into: first },
  {
    also: ", also with another chat opened meanwhile",
    into: first,
    meanwhile: async (app) => {
      await app.press(chatRow("Seeded chat 26"));
      await app.gone(NONE_SHOWN);
    },
  },
  {
    also: ", also when their window is closed meanwhile",
    into: async (app) => {
      app.key("ctrl+shift+o");
      await app.one({ text: /^Start a new chat, or open one/ });
      await open(app, "Seeded chat 25", "Seeded chat 25");
    },
    meanwhile: async (app) => {
      app.key("ctrl+shift+w");
      await app.gone(NONE_SHOWN);
    },
  },
];
for (const { also, into, meanwhile } of ORDERS)
  check(
    `messages written while the line is away arrive in the order they were written${also}`,
    async (world) => {
      const { app, server } = world;
      await into(app);
      await away(world);
      const mark = `${Date.now()}`.slice(-5);
      const words = ["first", "second", "third"].map((one) => `${mark} the ${one} of three`);
      for (const one of words) await send(app, one);
      await meanwhile?.(app);
      await back(world);
      const said = (): string =>
        chatFiles(server)
          .map(({ text }) => text)
          .join("\n");
      await until("all three", () => words.every((one) => said().includes(one)), 60_000);
      const places = words.map((one) => said().indexOf(one));
      expect(places).toEqual([...places].sort((a, b) => a - b));
      // Each once, whoever sent it.
      await Bun.sleep(3_000);
      for (const one of words) expect(saidOnServer(server, one)).toBe(1);
    },
  );

check(
  "a window that closed lets its link to the server go",
  async ({ app, server }) => {
    await first(app);
    // The chats of the tests before this one come back one after another once the line is there: 15 s at most between two
    // tries (`backoff.rs`).
    let before = 0;
    for (let same = 0; same < 20; same++) {
      const now = links(server);
      if (now === 0 || now !== before) same = 0;
      before = now;
      await Bun.sleep(1_000);
    }
    // Chats no workspace shows yet: one that is open comes to the front instead.
    for (const name of ["Seeded chat 28", "Run the long job"]) {
      app.key("ctrl+shift+o");
      await app.one({ text: /^Start a new chat, or open one/ });
      await open(app, name, name);
      await until("two windows", async () => (await app.windows()).length === 2);
      app.key("ctrl+shift+w");
      await until("one window", async () => (await app.windows()).length < 2);
    }
    // One more may stand: a ping's, kept 90 s, which is gone when nobody used the app a while (`pings.rs`).
    await until(
      `their links gone, ${before} before them`,
      () => links(server) <= before + 1,
      15_000,
    );
  },
  180_000,
);

/** Somewhere else to type while a new chat is on its way, and the way out of it. */
const ELSEWHERE: { where: string; field: Which; into?: (app: Desktop) => Promise<void> }[] = [
  {
    where: "a dialog",
    field: { name: "Folder path", kind: /Field/ },
    into: async (app) => {
      await app.press({ id: "folder" });
      await app.press({ says: /^Open a folder/, top: true });
    },
  },
  { where: "the chats' search", field: { id: "search-chats" } },
];
for (const { where, field, into } of ELSEWHERE)
  check(`what is typed in ${where} stays there when a new chat opens`, async ({ app, line }) => {
    await app.newChat();
    line.become({ delayMs: 500, bytesPerSecond: 1e9 });
    await app.say("a chat slow to open");
    await into?.(app);
    await app.press(field);
    let typed = "";
    const answered = async (): Promise<boolean> =>
      (await app.all({ text: "pong", in: await app.transcript() })).length > 0;
    for (let at = 0; !(await answered()); at++) {
      if (at > 150) throw new Error("the chat did not open");
      app.type(`/part${at}`);
      typed += `/part${at}`;
      await Bun.sleep(100);
    }
    await until("the last words", async () => (await app.one(field)).text === typed, 3_000);
    expect((await app.all(BOXES)).map((box) => box.text)).toEqual([""]);
    app.key("ctrl+a", "BackSpace", "Escape");
  });

check("Enter once more in the empty box does not stop the reply asked for", async ({ app }) => {
  await app.newChat();
  await app.say("stream_steady");
  app.key("Return", "Return", "Return");
  await app.one({ text: /Steady line 6:/ }, 20_000);
  app.key("Return");
  await app.one({ text: /Steady line 14:/ }, 20_000);
  await app.press({ name: /^Stop/, at: -1 });
  await app.one({ id: "send-button", name: "Send" });
});

check(
  "what is typed after Stop stays when the queued messages come back",
  async ({ app, line }) => {
    await app.newChat();
    await app.say("slow_tool");
    await app.one({ name: /^Stop/, at: -1 });
    await write(app, "it waits in line");
    app.key("ctrl+Return");
    await app.one({ name: "Queued messages" });
    line.become({ delayMs: 1_200, bytesPerSecond: 1e9 });
    await app.press({ name: /^Stop/, at: -1 });
    await write(app, "typed since");
    await until(
      "both in the box",
      async () => {
        const text = (await boxOf(app)).text ?? "";
        return text.includes("it waits in line") && text.includes("typed since");
      },
      40_000,
    );
    line.become(USUAL);
    await emptyBox(app);
  },
);

check(
  "a message still waiting behind another as Stop is pressed comes back into the box, and never goes",
  async ({ app, line, server }) => {
    await app.newChat();
    // A chat still opening has nothing to stop yet.
    await app.say("hello");
    await app.one({ kind: "Rich", text: "pong" }, 20_000);
    line.become({ delayMs: 1_200, bytesPerSecond: 1e9 });
    await app.say("slow_tool");
    await write(app, "it never went");
    app.key("ctrl+Return");
    await app.one({ name: "Queued messages" });
    await app.press({ name: /^Stop/, at: -1 });
    await until(
      "it in the box",
      async () => (await boxOf(app)).text?.includes("it never went") === true,
      40_000,
    );
    line.become(USUAL);
    await app.gone({ name: "Queued messages" });
    // What it waited behind has its answer by now, and so would it.
    await Bun.sleep(5_000);
    expect(saidOnServer(server, "it never went")).toBe(0);
    await emptyBox(app);
  },
);

check(
  "a new chat and its words stay when the window is split, and over another workspace",
  async ({ app }) => {
    await app.newChat();
    await write(app, "half a thought");
    app.key("ctrl+shift+o");
    await app.one({ text: /^Start a new chat, or open one/ });
    expect((await leftBox(app))?.text).toBe("half a thought");
    app.key("ctrl+shift+w");
    await app.gone({ text: /^Start a new chat, or open one/ });
    expect((await boxOf(app)).text).toBe("half a thought");
    await app.press({ kind: "ToolButton", name: "New workspace" });
    await app.one({ text: /^Start a new chat, or open one/ });
    await app.press({ kind: "Rectangle", name: "New workspace", at: 0 });
    await until(
      "the words again",
      async () => (await boxOf(app)).text === "half a thought",
      20_000,
    );
    await emptyBox(app);
  },
);

check("two new chats side by side have a box each", async ({ app }) => {
  await app.newChat();
  await write(app, "words on the left");
  app.key("ctrl+shift+o");
  await app.one({ text: /^Start a new chat, or open one/ });
  app.key("ctrl+o");
  await until("two boxes", async () => (await app.all(BOXES)).length === 2, 20_000);
  await Bun.sleep(1_000);
  expect((await boxOf(app)).text).toBe("");
  await write(app, "words on the right");
  expect((await leftBox(app))?.text).toBe("words on the left");
  await emptyBox(app);
  app.key("ctrl+shift+w");
  await until("one window", async () => (await app.all(BOXES)).length === 1);
  await emptyBox(app);
});

check("a picture in the box stays with its chat", async ({ app, server }) => {
  await first(app);
  await app.copyPicture(server.root);
  await app.press(await boxOf(app));
  app.key("ctrl+v");
  const chip = { name: /^Remove Image 1/ };
  await app.one(chip, 20_000);
  await open(app, "Seeded chat 29", "Seeded chat 29");
  await app.gone(chip);
  await first(app);
  await app.one(chip);
  expect((await boxOf(app)).text).toContain("[Image #1");
  await app.press(chip);
  await emptyBox(app);
});

check(
  "a file on its way up goes on after the line dropped, and begins anew at a server that was replaced",
  async (world) => {
    const { app, server, line } = world;
    await first(app);
    const words = Buffer.alloc(8 * 1024 * 1024, "words of a long log\n");
    const file = join(server.root, "long.log");
    writeFileSync(file, words);
    line.become({ delayMs: 50, bytesPerSecond: 1_000_000 });
    const before = line.bytes.up;
    await app.press(await boxOf(app));
    app.copyFile(file);
    app.key("ctrl+v");
    const gone = (bytes: number): Promise<unknown> =>
      until("a part of the file", () => line.bytes.up > before + bytes, 60_000);
    await gone(2_500_000);
    await away(world);
    expect(await app.all({ text: "Not uploaded" })).toEqual([]);
    await back(world);
    await gone(5_000_000);
    await server.halt("SIGKILL");
    await server.run();
    await app.one({ text: "8.0 MB" }, 90_000);
    await app.press(await boxOf(app));
    app.type("read the log");
    app.key("Return");
    await until("the message", () => saidOnServer(server, "read the log") === 1, 30_000);
    const there = spawnSync("find", [server.root, "-path", "*local*", "-name", "long*.log"], {
      encoding: "utf8",
    }).stdout.trim();
    expect(there.split("\n")).toHaveLength(1);
    expect(readFileSync(there).equals(words)).toBe(true);
  },
  240_000,
);
