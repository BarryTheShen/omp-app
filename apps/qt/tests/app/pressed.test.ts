import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Desktop, type Item, keep, type Rect, type Which } from "./desktop";
import { first } from "./features";
import { chatRow, close, menuOf, type OverLine, overLine, railButton, saidOnServer } from "./line";
import { PATIENCE, type Server, until } from "./server";

/**
 * What is pressed shows at the press, while the server's answer is still on its way: over a far line an answer takes 0.3
 * to 1 s, and a row that had not moved was pressed again (Dec 25).
 */
/** 300 ms each way: nothing the server says of a press is here sooner than this. */
const TRIP = 600;
/** Within this of a press it shows: looking for it takes some of the time. */
const AT_ONCE = 150;

let world: OverLine | undefined;
beforeAll(async () => {
  world = await overLine("none");
  await first(world.app);
}, 240_000);
afterAll(async () => {
  if (world !== undefined) await close(world);
}, 60_000);

const check = (name: string, run: (app: Desktop) => Promise<void>): void => {
  test(
    name,
    async () => {
      if (world === undefined) throw new Error("the app did not open");
      const { app, line } = world;
      try {
        await run(app);
      } catch (failure) {
        await keep(app, name).catch(() => undefined);
        throw failure;
      } finally {
        app.atOnce = false;
        line.become({ delayMs: 0, bytesPerSecond: 1e9 });
      }
    },
    120_000 * PATIENCE,
  );
};
const server = (): Server => {
  if (world === undefined) throw new Error("the app did not open");
  return world.server;
};
/** Asks the server as a device that is not paired yet does, from this computer unless another address is given. */
async function post(path: string, body: object, from?: string): Promise<Record<string, string>> {
  const { origin } = server();
  const answer = await fetch(`${origin}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin,
      ...(from === undefined ? {} : { "x-forwarded-for": from }),
    },
    body: JSON.stringify(body),
  });
  expect(answer.ok).toBe(true);
  return (await answer.json()) as Record<string, string>;
}
const far = (): void => world?.line.become({ delayMs: TRIP / 2, bytesPerSecond: 1e9 });

/** Presses it, and says how long `shows` took from then. */
async function took(app: Desktop, which: Item, shows: () => Promise<boolean>): Promise<number> {
  await app.press(which);
  const pressed = Date.now();
  while (!(await shows())) {
    if (Date.now() - pressed > 5_000) throw new Error("the press did not show");
    await Bun.sleep(5);
  }
  return Date.now() - pressed;
}

check(
  "chats pinned in a row, then unpinned in a row: each at once, and all stay so",
  async (app) => {
    const names = ["Seeded chat 28", "Seeded chat 27", "Seeded chat 26"];
    const list = await app.one({ id: "chat-list" });
    /** The rows between Pinned and Chats. */
    const pinned = async (): Promise<string[]> => {
      const items = await app.all({ in: list });
      const at = (words: string) =>
        items.find(({ kind, text }) => kind === "Label" && text === words)?.y;
      const [from, to] = [at("Pinned"), at("Chats")];
      if (from === undefined || to === undefined) return [];
      return names.filter((name) =>
        items.some(
          (item) =>
            item.kind === "ChatListRow" &&
            item.name?.startsWith(name) &&
            item.y > from &&
            item.y < to,
        ),
      );
    };
    const button = async (name: string, says: RegExp): Promise<Item> => {
      const { x, y, w, h } = await app.still(chatRow(name));
      app.move(x + 40, y + h / 2);
      return app.still({ name: says, in: { x, y, w, h }, at: 0 });
    };
    far();
    for (const [at, name] of names.entries())
      expect(
        await took(app, await button(name, /^Pin/), async () => (await pinned()).length === at + 1),
      ).toBeLessThan(AT_ONCE);
    await Bun.sleep(names.length * TRIP + 1_500);
    expect(await pinned()).toHaveLength(3);
    for (const [at, name] of names.entries())
      expect(
        await took(
          app,
          await button(name, /^Unpin/),
          async () => (await pinned()).length === 2 - at,
        ),
      ).toBeLessThan(AT_ONCE);
    await Bun.sleep(names.length * TRIP + 1_500);
    expect(await pinned()).toEqual([]);
    expect(await app.all({ text: /Could not change the pin/ })).toEqual([]);
  },
);

check(
  "a thread pinned, renamed and closed in its row, and closed and reopened in its head",
  async (app) => {
    const row = async (name: RegExp): Promise<boolean> =>
      (await app.all({ kind: "ThreadRow", name })).length > 0;
    const action = async (name: string): Promise<Item> => {
      const place = await app.still({ kind: "ThreadRow", at: 0 });
      app.move(place.x + 60, place.y + 10);
      return app.still({ name, in: await app.one({ kind: "ThreadRow", at: 0 }) });
    };
    await app.press({ kind: /RailButton|ToolButton/, name: "Workbench" });
    await app.one({ kind: "ThreadRow", name: /^A thread to read, Open/ });
    far();
    expect(
      await took(app, await action("Pin to the top"), () => row(/^A thread to read, .*pinned/)),
    ).toBeLessThan(AT_ONCE);
    await app.press(await action("Rename"));
    await until(
      "the name's field",
      async () => (await app.all({ name: "Thread name", kind: /Field/ }))[0]?.focus === true,
    );
    app.key("ctrl+a");
    app.type("A thread renamed");
    app.key("Return");
    await until("its new name", () => row(/^A thread renamed, Open, pinned/), AT_ONCE);
    // The answers of all three come meanwhile: none takes one of them back.
    await Bun.sleep(3 * TRIP);
    expect(await row(/^A thread renamed, Open, pinned/)).toBe(true);
    await app.press({ kind: "ThreadRow", name: /^A thread renamed/ });
    const head: Which = { name: "Close thread", top: true };
    const reopen = async (): Promise<boolean> =>
      (await app.all({ says: "Reopen", top: true })).length > 0;
    expect(await took(app, await app.still(head), reopen)).toBeLessThan(AT_ONCE);
    await Bun.sleep(2 * TRIP);
    expect(
      await took(
        app,
        await app.still({ says: "Reopen", top: true, at: 0 }),
        async () => !(await reopen()),
      ),
    ).toBeLessThan(AT_ONCE);
    await Bun.sleep(2 * TRIP);
    expect(await reopen()).toBe(false);
  },
);

check("a to-do started, moved, ticked and removed", async (app) => {
  const area = await (async (): Promise<Item> => {
    app.key("ctrl+shift+d");
    return app.one({ id: "dashboard" });
  })();
  await app.press({ says: "To do", in: area, at: 0 });
  // The page's other parts come in, and move it.
  await app.settle();
  for (const words of ["Water the plants", "Call the school", "Buy bread"]) {
    await app.press({ name: "New to-do", in: area });
    app.type(words);
    app.key("Return");
    await app.one({ kind: "TodoItem", name: new RegExp(words), in: area }, 20_000);
  }
  const rows = async (): Promise<string[]> =>
    (await app.all({ kind: "TodoItem", in: area })).map(({ name }) => name ?? "");
  far();
  const tool = async (words: string, name: string | RegExp): Promise<Item> => {
    const row = await app.still({ kind: "TodoItem", name: new RegExp(words), in: area });
    app.move(row.x + 60, row.y + row.h / 2);
    return app.still({ name, in: row });
  };
  const before = await rows();
  expect(
    await took(
      app,
      await tool("Buy bread", /^Move up/),
      async () => (await rows())[1] === before[2],
    ),
  ).toBeLessThan(AT_ONCE);
  expect(
    await took(
      app,
      await tool("Call the school", /^Remove/),
      async () => (await rows()).length === 2,
    ),
  ).toBeLessThan(AT_ONCE);
  expect(
    await took(
      app,
      await tool("Water the plants", /^Done/),
      async () => (await rows()).length === 1,
    ),
  ).toBeLessThan(AT_ONCE);
  await Bun.sleep(5 * TRIP);
  expect(await rows()).toEqual([before[2] as string]);
  // The row that took the ticked one's place is not ticked.
  expect((await app.one({ name: /^Done: Buy bread/, in: area })).checked).not.toBe(true);
  app.key("alt+Left");
});

check("a chat deleted is out of the list, and stays out while the list is read", async (app) => {
  const name = "Seeded chat 25";
  const rows = async (): Promise<number> => (await app.all(chatRow(name))).length;
  await menuOf(app, chatRow(name));
  await app.press({ says: /^Delete/, top: true });
  const button = await app.still({ says: "Delete", kind: /Button/, top: true });
  far();
  expect(await took(app, button, async () => (await rows()) === 0)).toBeLessThan(AT_ONCE);
  for (const until = Date.now() + 5 * TRIP; Date.now() < until; await Bun.sleep(20))
    expect(await rows()).toBe(0);
  expect((await app.all(chatRow("Seeded chat 24"))).length).toBe(1);
  expect(await app.all({ text: /^Could not delete it/ })).toEqual([]);
});

check(
  "tasks moved, removed and sent now; a double click removes one, not the one that moved up",
  async (app) => {
    app.key("ctrl+shift+d");
    const area = await app.one({ id: "dashboard" });
    const part = (which: Which): Which => ({ ...which, in: area });
    const texts = ["first in an hour", "second in an hour", "third in an hour", "fourth"];
    for (const text of texts) {
      await app.press(part({ says: "Tasks", at: 0 }));
      await app.press(part({ says: "New task" }));
      await app.press(part({ name: "Message", kind: /Area|Edit/ }));
      app.type(text);
      await app.press(part({ says: "At a time", kind: /RadioButton/ }));
      app.wheel(await app.one(part({ name: "Day" })), 3);
      await app.settle();
      await app.press(part({ says: "Queue it" }));
      await app.gone(part({ says: "Queue it" }));
    }
    await app.press(part({ says: "Tasks", at: 0 }));
    /** The queue from the top. */
    const queue = async (): Promise<string[]> =>
      (await app.all(part({ kind: /Rectangle/, name: /in an hour$|^fourth$/ })))
        .sort((a, b) => a.y - b.y)
        .map((card) => card.name ?? "");
    const tool = async (text: string, name: string): Promise<Item> => {
      const { x, y, w, h } = await app.still(part({ name: text, kind: /Rectangle/ }));
      return app.still({ says: name, in: { x, y, w, h }, at: 0 });
    };
    const [one, two, three, four] = texts as [string, string, string, string];
    expect(await queue()).toEqual(texts);
    far();
    expect(
      await took(app, await tool(four, "Move up"), async () => (await queue())[2] === four),
    ).toBeLessThan(AT_ONCE);
    // So soon after another press it would be the other half of a double click.
    await Bun.sleep(400);
    const first = await tool(one, "Remove task");
    await app.press(first, { times: 2 });
    await until("it to go", async () => (await queue()).length === 3, AT_ONCE);
    for (const until = Date.now() + 5 * TRIP; Date.now() < until; await Bun.sleep(20))
      expect(await queue()).toEqual([two, four, three]);
    const free = async (): Promise<boolean> =>
      (await app.all(part({ text: /As soon as its chat is free/ }))).length === 1;
    expect(await took(app, await tool(two, "Send now"), free)).toBeLessThan(AT_ONCE);
    await until("it in a chat", () => saidOnServer(server(), two) === 1, 40_000);
    await until("it out of the queue", async () => (await queue()).length === 2, 20_000);
    app.key("alt+Left");
  },
);

check(
  "a chat paused and continued from the dashboard; a double click does not take it back",
  async (app) => {
    await app.newChat();
    await app.say("hello");
    await app.one({ kind: "Rich", text: "pong", at: -1 }, 20_000);
    app.key("ctrl+shift+d");
    const area = await app.one({ id: "dashboard" });
    await app.press({ says: "Chats", in: area, at: 0 });
    const card: Which = { name: /, (Idle|Paused|Continuing\u2026|Working)$/, in: area, at: 0 };
    const says = async (words: RegExp): Promise<boolean> =>
      words.test((await app.one(card)).name ?? "");
    const button = async (): Promise<Item> => {
      const { x, y, w, h } = await app.still(card);
      return app.still({ name: /^(Pause|Continue) /, in: { x, y, w, h }, at: 0 });
    };
    await until("an idle chat", () => says(/Idle$/), 20_000);
    far();
    await app.press(await button(), { times: 2 });
    await until("it to say so", () => says(/Paused$/), AT_ONCE);
    for (const until = Date.now() + 6 * TRIP; Date.now() < until; await Bun.sleep(20))
      expect(await says(/Paused$/)).toBe(true);
    expect(await took(app, await button(), () => says(/Continuing\u2026$/))).toBeLessThan(AT_ONCE);
    await until("what it does", () => says(/Idle$/), 10_000);
    app.key("alt+Left");
  },
);

check(
  "a device let in: it goes at the press, the other waits for its answer, a double click never lets both in",
  async (app) => {
    const asked: Record<string, string> = {};
    for (const name of ["First laptop", "Second laptop"])
      asked[name] = (await post("/pair/ask", { name, kind: "desktop-window" })).requestId ?? "";
    const asks = async (name: string): Promise<boolean> =>
      (await app.all({ text: new RegExp(`^${name} `), top: true })).length > 0;
    const buttons = async (says: string): Promise<Item[]> =>
      app.all({ says, kind: "AnswerButton" });
    // Both stand in it side by side.
    await until("both to be asked for", async () => (await buttons("Allow")).length === 2);
    for (const name of Object.keys(asked)) expect(await asks(name)).toBe(true);
    const allow = await app.still({ says: "Allow", kind: "AnswerButton", at: 0 });
    // So soon after another one came, a press was meant for what stood there before.
    await Bun.sleep(400);
    far();
    await app.press(allow, { times: 2 });
    await until("the first to go", async () => !(await asks("First laptop")), AT_ONCE);
    expect(await asks("Second laptop")).toBe(true);
    expect((await buttons("Deny")).map((one) => one.disabled)).toEqual([true]);
    await until(
      "the other's turn",
      async () => (await buttons("Deny"))[0]?.disabled !== true,
      5_000,
    );
    expect(
      (await post("/pair/claim", { requestId: asked["Second laptop"], keep: "host" })).status,
    ).toBe("waiting");
    await app.press({ says: "Deny", kind: "AnswerButton", at: 0 });
    await until("the prompt to close", async () => !(await asks("Second laptop")), 300);
    world?.line.become({ delayMs: 0, bytesPerSecond: 1e9 });
    // It is a paired device once it has taken its key.
    const taken = await post("/pair/claim", { requestId: asked["First laptop"], keep: "host" });
    expect(taken.status).toBe("paired");
    await app.press({ name: "Settings" });
    const page = await app.still({ text: /^Its version, how it looks/, top: true });
    const row: Which = { name: "Old laptop", top: true, at: 0 };
    await until("the devices", async () => {
      app.wheel({ x: page.x, y: page.y + 200, w: 200, h: 20 }, 4);
      await app.settle();
      return (await app.all({ says: /^Pair a new device$/, top: true })).length > 0;
    });
    const inRow = async (name: string): Promise<Rect> => {
      const { y } = await app.still({ name, top: true, at: 0 });
      return { x: page.x, y: y - 8, w: 830, h: 56 };
    };
    await app.press({ says: "Rename", in: await inRow("First laptop"), at: 0 });
    const field = await app.still({ name: "Device name", kind: /Field/, top: true, at: 0 });
    await app.press(field);
    app.key("ctrl+a");
    app.type("Old laptop");
    const besideIt = { x: page.x, y: field.y - 8, w: 830, h: 56 };
    const save = await app.still({ says: "Save", kind: /Button/, in: besideIt, at: 0 });
    const renamed: Which = { name: "Old laptop", kind: "Label", top: true, at: 0 };
    far();
    expect(await took(app, save, async () => (await app.all(renamed)).length > 0)).toBeLessThan(
      AT_ONCE,
    );
    for (const until = Date.now() + 3 * TRIP; Date.now() < until; await Bun.sleep(20))
      expect((await app.all(renamed)).length).toBe(1);
    await app.press({ says: "Remove", in: await inRow("Old laptop"), at: 0 });
    const sure = await app.still({ says: "Remove", kind: /Button/, top: true, at: -1 });
    far();
    expect(await took(app, sure, async () => (await app.all(row)).length === 0)).toBeLessThan(
      AT_ONCE,
    );
    await Bun.sleep(4 * TRIP);
    expect(await app.all(row)).toEqual([]);
    app.key("Escape");
  },
);

check(
  "a request denied in Settings goes, and the next one's buttons wait for its answer",
  async (app) => {
    // From another address than the one turned down before: at the second time all that wait from there are.
    for (const name of ["Third laptop", "Fourth laptop"]) {
      const asked = await post("/pair/ask", { name, kind: "desktop-window" }, "100.64.0.9");
      expect(asked.requestId).toBeDefined();
    }
    const answers: Which = { kind: "AnswerButton" };
    // Put away, both wait in Settings.
    await until("both to be asked for", async () => (await app.all(answers)).length === 4, 20_000);
    app.key("Escape");
    await app.gone(answers);
    await app.press({ name: "Settings" });
    const page = await app.still({ text: /^Its version, how it looks/, top: true });
    const denies = async (): Promise<Item[]> =>
      (await app.see()).filter((item) => item.name === "Deny" && /Button/.test(item.kind));
    await until("both requests", async () => {
      app.wheel({ x: page.x, y: page.y + 200, w: 200, h: 20 }, 4);
      await app.settle();
      return (await denies()).length === 2;
    });
    const [first] = await denies();
    far();
    await app.press(first as Item, { times: 2 });
    await until(
      "one to go, the other to wait",
      async () => {
        const left = await denies();
        return left.length === 1 && left[0]?.disabled === true;
      },
      AT_ONCE,
    );
    await until("the other's turn", async () => (await denies())[0]?.disabled !== true, 5_000);
    expect(await denies()).toHaveLength(1);
    await app.press((await denies())[0] as Item);
    await until("it to go", async () => (await denies()).length === 0, AT_ONCE);
    app.key("Escape");
  },
);

check("an MCP server removed is out of the list, and stays out", async (app) => {
  // The page lists what the open chat has too: this one is read before the server is there.
  await app.press(chatRow("Seeded chat 24"));
  await app.one({ kind: "Rich", text: "Seeded chat 24" }, 20_000);
  await app.settle();
  const folder = join(server().folder, ".omp");
  mkdirSync(folder, { recursive: true });
  const one = { type: "stdio", command: "true", enabled: false };
  writeFileSync(
    join(folder, "mcp.json"),
    JSON.stringify({ mcpServers: { "keeps-on": one, "goes-away": one } }),
  );
  await app.press({ name: "Settings" });
  await app.press({ id: "settings-tab-tools" });
  const row = (name: string): Which => ({ text: name, kind: "Label", top: true, at: 0 });
  const { x, y } = await app.still(row("goes-away"));
  await app.press({ says: "Remove", in: { x: x - 20, y, w: 830, h: 90 }, at: 0 });
  const sure = await app.still({ says: "Remove", kind: /Button/, top: true, at: -1 });
  far();
  const gone = async (): Promise<boolean> => (await app.all(row("goes-away"))).length === 0;
  // The question names it too, until it is closed.
  expect(await took(app, sure, gone)).toBeLessThan(2 * AT_ONCE);
  for (const until = Date.now() + 5 * TRIP; Date.now() < until; await Bun.sleep(20))
    expect(await gone()).toBe(true);
  expect((await app.all(row("keeps-on"))).length).toBe(1);
  expect(
    Object.keys(JSON.parse(readFileSync(join(folder, "mcp.json"), "utf8")).mcpServers),
  ).toEqual(["keeps-on"]);
  app.key("Escape");
});

check("a page of the browser closed is out of its row, and another shows", async (app) => {
  await app.press({ kind: /RailButton|ToolButton/, name: "Browser" });
  await app.press({ says: "Start the browser" });
  const panel = await app.one({ id: "side-panel" });
  const more: Which = { says: "+", kind: /Button/, in: panel, at: 0 };
  await app.one(more, 60_000);
  /** Also those scrolled out of their row. */
  const crosses = async (): Promise<Item[]> =>
    (await app.see("whole")).filter(({ kind, text }) => /Button/.test(kind) && text === "×");
  for (let pages = (await crosses()).length + 1; pages <= 3; pages++) {
    // It stands in the panel, however many pages there are.
    const { x, y, w, h } = await app.still(more);
    expect(x + w).toBeLessThanOrEqual(panel.x + panel.w);
    await app.press({ says: "+", kind: /Button/, in: { x, y, w, h }, at: 0 });
    await until("one more page", async () => (await crosses()).length === pages, 20_000);
    await app.settle();
  }
  const cross = await app.still({ kind: /Button/, says: "×", in: panel, at: -1 });
  far();
  expect(await took(app, cross, async () => (await crosses()).length === 2)).toBeLessThan(AT_ONCE);
  for (const until = Date.now() + 4 * TRIP; Date.now() < until; await Bun.sleep(20))
    expect(await crosses()).toHaveLength(2);
  expect(await app.all({ text: "No page is open.", in: panel })).toEqual([]);
});

check("the Usage panel says nothing is wrong while a chat opens", async (app) => {
  await app.press({ kind: /RailButton|ToolButton/, name: "Usage" });
  far();
  for (const name of ["Seeded chat 27", "Seeded chat 26"]) {
    await app.press(chatRow(name));
    for (const until = Date.now() + 8 * TRIP; Date.now() < until; await Bun.sleep(20))
      expect(await app.all({ text: /^Could not read this chat's usage/ })).toEqual([]);
  }
});

check("a switch stays as pressed", async (app) => {
  if ((await app.all({ id: "side-panel", name: "Usage" })).length === 0)
    await app.press({ kind: /RailButton|ToolButton/, name: "Usage" });
  const turn: Which = { kind: "AppSwitch", name: "Pause this chat at its usage limit" };
  const on = async (): Promise<unknown> => (await app.one(turn)).checked;
  await app.still(turn);
  far();
  const seen = new Set<unknown>();
  await app.press(turn);
  await Bun.sleep(50);
  for (const until = Date.now() + 3 * TRIP; Date.now() < until; await Bun.sleep(20))
    seen.add(await on());
  expect([...seen]).toEqual([true]);
});

check(
  "another file opened as a save is on its way: what was saved does not come back over a newer one",
  async (app) => {
    const path = join(server().folder, "README.md");
    await app.press(railButton("Files"));
    const panel = await app.still({ id: "side-panel" });
    const row = (name: string): Promise<Item> =>
      app.still({ name, kind: "Rectangle", at: 0, in: panel });
    await app.press(await row("src"));
    await row("main.ts");
    await app.press(await row("README.md"));
    await app.press(await app.still({ says: "Edit", kind: /Button/, in: panel }));
    const editor: Which = { name: /^Edit README\.md/ };
    await until("the editor", async () => (await app.all(editor))[0]?.focus === true);
    app.key("ctrl+End");
    app.type("Saved late.");
    await until("the words", async () => /late/.test((await app.all(editor))[0]?.text ?? ""));
    const other = await row("main.ts");
    far();
    app.key("ctrl+s");
    await app.press(other);
    await until("the file", () => readFileSync(path, "utf8").includes("Saved late."), 10_000);
    await Bun.sleep(3 * TRIP);
    writeFileSync(path, "# Read me\n\nNewer words.\n");
    await app.press(await row("README.md"));
    await app.one({ text: /Newer words\./, in: panel }, 10_000);
    expect(await app.all({ text: "Restored unsaved edits." })).toEqual([]);
    await app.press({ name: "Close the file" });
    await app.press(railButton("Files"));
  },
);
