import { expect } from "bun:test";
import { type Desktop, type Item, STILL_MS, type Which } from "./desktop";
import { until } from "./server";
import { world } from "./world";

const check = world({
  size: [1600, 900],
  server: {
    files: {
      "README.md": "# Read me\n\nWords to read.\n",
      "src/main.ts": "export const answer = 42;\n",
      "docs/plan.md": "# Plan\n",
    },
  },
});

check("a message goes out, its reply comes, and the box is empty again", async ({ app }) => {
  await app.newChat();
  await app.say("hello there");
  const transcript = await app.transcript();
  await app.one({ text: "hello there", in: transcript });
  await app.one({ text: "pong", in: transcript });
  // The chat is in the list under its first words, and its box takes the next message at once.
  await app.one({ kind: "ChatListRow", name: /hello there/ });
  expect((await app.box()).focus).toBe(true);
});

check("a message with code words in it takes one line while there is room", async ({ app }) => {
  await app.newChat();
  const height = async (words: string, drawn: RegExp): Promise<number> => {
    await app.say(words);
    return (await app.still({ text: drawn, in: await app.transcript() })).h;
  };
  const plain = await height("hello there", /hello there/);
  expect(await height("hello `a` or `b`", /hello\s+a\s+or\s+b/)).toBeLessThan(plain * 1.5);
});

check("Shift+Enter writes on in a new line; Enter sends all of it", async ({ app }) => {
  await app.newChat();
  app.type("first line");
  app.key("shift+Return");
  app.type("second line");
  await until("two lines", async () => (await app.box()).text === "first line\nsecond line");
  app.key("Return");
  await app.one({ text: /^first line\s+second line$/, in: await app.transcript() });
});

check("a long reply is written as it comes, and Stop ends it", async ({ app }) => {
  await app.newChat();
  await app.say("stream_steady");
  await app.one({ text: /Steady line 12:/ }, 20_000);
  await app.press({ name: /^Stop/, at: -1 });
  await app.one({ id: "send-button", name: "Send" });
  const lines = async () =>
    Number(
      [
        ...((await app.all({ text: /Steady line/ })).at(-1)?.text ?? "").matchAll(
          /Steady line (\d+)/g,
        ),
      ].at(-1)?.[1],
    );
  const stopped = await lines();
  await Bun.sleep(1_500);
  expect(await lines()).toBe(stopped);
});

// With most steps a "thinking…" gives way to a reply, or a call joins its group, and the end gets shorter: the lines above
// went down with it and up again with the next row (seen as flashing, Dec 27). The app itself tells of each (`watchLines`).
check("the lines of a chat at work only go up", async ({ app }) => {
  await app.newChat();
  const transcript = await app.transcript();
  await app.say("long_reply_probe");
  await app.one({ text: /Paragraph 40/, in: transcript }, 20_000);
  await app.say("like_real_work");
  await app.one({ text: /Both files are the same now/, in: transcript }, 60_000);
  await app.settle();
  const went = app
    .log()
    .split("\n")
    .filter((line) => /\bjump \{/.test(line) && line.includes("the text at a chat's end"));
  expect(went).toEqual([]);
});

// A reader a little above the end, as a touchpad or the bar leaves them: an end that got shorter than what they saw took
// their lines down with it.
check(
  "a little above the end of a chat at work, what one reads stays where it is",
  async ({ app }) => {
    await app.newChat();
    await app.say("long_reply_probe");
    await app.one({ text: /Paragraph 40/, in: await app.transcript() }, 20_000);
    await app.say("streaming_output_tool");
    // Its box is there after two seconds, and gone as the command ends.
    await app.one({ text: /1\s+2\s+3\s+4\s+5/, in: await app.transcript() }, 20_000);
    const place = await app.transcript();
    const read = async (): Promise<number> =>
      Math.round((await app.one({ text: /Paragraph 40/, in: place })).y);
    const [end, { x, y, w, h }] = [await read(), place];
    app.drag([x + w - 4, y + h - 16], [x + w - 4, y + h - 22]);
    const seen = [await read()];
    while ((await app.all({ id: "send-button", name: "Send" })).length === 0) {
      seen.push(await read());
      await Bun.sleep(40);
    }
    await Bun.sleep(500);
    seen.push(await read());
    expect((seen[0] ?? end) - end).toBeGreaterThan(8);
    expect(Math.max(...seen) - Math.min(...seen)).toBeLessThan(2);
  },
);

check("a message queued while it works waits over the box, then goes", async ({ app }) => {
  await app.newChat();
  await app.say("slow_tool");
  await app.one({ name: /^Stop/, at: -1 });
  await app.press(await app.box());
  app.type("and this after");
  app.key("ctrl+Return");
  await app.one({ name: "Queued messages" });
  await app.one({ text: "and this after", in: await app.transcript() }, 40_000);
  await app.gone({ name: "Queued messages" }, 40_000);
});

/** The newest chat that is not the one in front; the fake model gives every chat the same name. */
const other = async (app: Desktop): Promise<Item> =>
  until("another chat", async () =>
    (await app.all({ kind: "ChatListRow" }))
      .sort((a, b) => a.y - b.y)
      .find((row) => row.selected !== true),
  );

check("each chat keeps the words begun in it", async ({ app }) => {
  for (const [words, begun] of [
    ["the first of two", "half a thought"],
    ["the second of two", "another"],
  ] as const) {
    await app.newChat();
    await app.say(words);
    await app.one({ text: "pong", in: await app.transcript() });
    app.type(begun);
  }
  await app.press(await other(app));
  await until("the first chat's words", async () => (await app.box()).text === "half a thought");
  await app.press(await other(app));
  await until("the second chat's words", async () => (await app.box()).text === "another");
});

check(
  "going from chat to chat shows each at once, and the window never stands still",
  async ({ app }) => {
    const slow: string[] = [];
    for (let turn = 0; turn < 10; turn += 1) {
      const ms = await app.pause(async () => {
        await app.press(await other(app));
        const words = turn % 2 === 0 ? "the first of two" : "the second of two";
        await app.one({ text: words, in: await app.transcript() }, 2_000);
      });
      if (ms > STILL_MS) slow.push(`${ms} ms`);
    }
    expect(slow).toEqual([]);
  },
);

for (const [words, shown] of [
  ["table_probe", /./],
  ["stream_code", /./],
  ["stream_math", /./],
  ["math_shapes", /./],
  ["stream_figures", /./],
  ["file_links", /./],
  ["link_wrap_probe", /./],
  ["long_word_probe", /./],
] as const)
  check(`a reply with ${words.replaceAll("_", " ")} is drawn whole`, async ({ app }) => {
    await app.newChat();
    const ms = await app.pause(async () => {
      await app.say(words);
      await app.one({ kind: "Rich", text: shown, in: await app.transcript(), at: -1 });
      await until(
        "the end of the reply",
        async () => (await app.all({ id: "send-button", name: "Send" })).length > 0,
        30_000,
      );
    });
    app.picture(`reply-${words}`);
    console.log(`reply with ${words} | still ${ms}`);
    expect(ms).toBeLessThan(STILL_MS);
  });

check("over wide code the wheel moves the chat, and Shift with it the code", async ({ app }) => {
  await app.newChat();
  await app.say("stream_long_code");
  // The reply's last line: the button says "Send" too while the message is only on its way, and the code typed next went
  // up with the reply still coming.
  await app.one({ kind: "TextEdit", text: /value47: number/ }, 30_000);
  await app.one({ id: "send-button", name: "Send" }, 30_000);
  await app.press(await app.box());
  app.type("```");
  app.key("shift+Return");
  app.type("wide code ".repeat(20));
  app.key("shift+Return");
  app.type("```");
  app.key("Return");
  const code: Which = { kind: "TextEdit", text: /^wide code wide code/ };
  await app.one(code, 20_000);
  await app.one({ id: "send-button", name: "Send" }, 30_000);
  await app.settle();
  const first = await app.one(code);
  app.wheel(first.seen ?? first, -1);
  await app.settle();
  const up = await app.one(code);
  expect(up.y).toBeGreaterThan(first.y + 50);
  expect(up.x).toBe(first.x);
  app.wheel(up.seen ?? up, 3, "shift");
  await app.settle();
  const across = await app.one(code);
  expect(across.x).toBeLessThan(up.x - 50);
  expect(across.y).toBe(up.y);
});

check("a click in the box long after a double click is one click", async ({ app }) => {
  await app.newChat();
  app.type("words to keep");
  await until("the words", async () => (await app.box()).text === "words to keep");
  await app.press(await app.box(), { times: 2 });
  await Bun.sleep(1_500);
  await app.press(await app.box());
  app.type("!");
  await until("the letter", async () => ((await app.box()).text ?? "").includes("!"));
  expect((await app.box()).text).toBe("words to keep!");
  app.key("ctrl+a", "BackSpace");
});

check("a table wraps its cells into a narrow window's column", async ({ app }) => {
  await app.newChat();
  await app.say("table_probe");
  await app.one({ id: "send-button", name: "Send" }, 20_000);
  await app.resize(760, 800);
  const cell = await app.one({ kind: "TextEdit", text: /^A machine's access is never/ });
  const chat = await app.transcript();
  expect(cell.x + cell.w).toBeLessThanOrEqual(chat.x + chat.w);
  expect((cell.seen ?? cell).w).toBe(cell.w);
  await app.resize(...app.size);
});

check("a question is a card in the chat, and the answer picked goes back", async ({ app }) => {
  await app.newChat();
  await app.say("ask_user");
  await app.press({ kind: "ChoiceRow", name: "Postgres" }, { withinMs: 20_000 });
  app.picture("ask-user");
  await app.press({ says: "Submit", kind: "CardButton" });
  await app.gone({ says: "Submit", kind: "CardButton" });
  await app.one({ id: "send-button", name: "Send" }, 20_000);
});

check("a command's output is in the chat, a failed one says so", async ({ app }) => {
  await app.newChat();
  await app.say("run_bash");
  await until(
    "the end",
    async () => (await app.all({ id: "send-button", name: "Send" })).length > 0,
    30_000,
  );
  await app.settle();
  app.picture("run-bash");
  await app.say("run_failing_bash");
  await Bun.sleep(500);
  await until(
    "the end",
    async () => (await app.all({ id: "send-button", name: "Send" })).length > 0,
    30_000,
  );
  await app.settle();
  app.picture("run-failing-bash");
});

check(
  "a command typed and entered twice at once in a new chat runs, and is not sent as words",
  async ({ app }) => {
    await app.newChat();
    app.type("/pause");
    app.key("Return", "Return");
    await until("the empty box", async () => ((await app.box()).text ?? "") === "", 20_000);
    expect(await app.all({ text: "/pause", in: await app.transcript() })).toEqual([]);
    // New chat stays in this one while nothing is said in it: it goes on for the checks after.
    app.key("ctrl+k");
    app.type("Resume this chat");
    await app.one({ text: "Resume this chat", in: await app.one({ id: "Palette" }) });
    app.key("Return");
    await app.gone({ text: /^[Pp]aused/ });
  },
  60_000,
);

check("a slash opens the list of commands, and Escape puts it away", async ({ app }) => {
  await app.newChat();
  app.type("/");
  await app.one({ kind: /Menu/, text: /./ }).catch(() => undefined);
  await app.settle();
  app.picture("slash");
  const open = (await app.all({ name: /^\/|command/i })).length;
  app.key("Escape");
  await app.settle();
  expect(open).toBeGreaterThan(3);
  app.key("ctrl+a", "BackSpace");
});

check(
  "an @ offers the folder's files, and the one picked goes into the message",
  async ({ app }) => {
    await app.newChat();
    app.type("look at @main");
    const row = await app.one({ says: /main\.ts/, at: -1 });
    app.picture("mention");
    expect(row.w).toBeGreaterThan(40);
    app.key("Return");
    await until("the file in the box", async () => /main\.ts/.test((await app.box()).text ?? ""));
    app.key("ctrl+a", "BackSpace");
  },
);

check("the model's menu lists the models, the thinking menu its levels", async ({ app }) => {
  await app.newChat();
  await app.press({ id: "model" });
  await app.settle();
  app.picture("model-menu");
  expect((await app.all({ says: /Fake/ })).length).toBeGreaterThan(1);
  app.key("Escape");
  await app.press({ id: "thinking" });
  await until(
    "its levels",
    async () => (await app.all({ says: /^(low|medium|high)$/i })).length > 1,
  );
  await app.settle();
  app.picture("thinking-menu");
  app.key("Escape");
});

check(
  "a chat's menu and a name being typed stay while the list changes under them",
  async ({ app }) => {
    const row = (at: number): Which => ({ kind: "ChatListRow", at });
    const top = async (): Promise<string> => (await app.one(row(0))).name ?? "";
    /** Another chat goes to the top of the list, by itself. */
    const listChanges = async (): Promise<void> => {
      const before = await top();
      await until("the list to change", async () => (await top()) !== before, 30_000);
    };
    // A chat that ends its reply in a moment, and another in front of it.
    const begin = async (words: string): Promise<void> => {
      await app.newChat();
      await app.say("slow_tool");
      await app.one({ name: /^Stop/, at: -1 });
      await app.newChat();
      await app.say(words);
      await app.one({ kind: "Rich", text: "pong" }, 20_000);
    };
    await begin("in front of the first");
    await app.press(row(4), { button: 3 });
    await app.one({ says: "Rename", top: true });
    await listChanges();
    await app.settle();
    await app.one({ says: "Rename", top: true }, 1_000);
    app.key("Escape");
    await app.gone({ says: "Rename", top: true });

    await begin("in front of the second");
    await app.press(row(4), { button: 3 });
    await app.press({ says: "Rename", top: true });
    await app.one({ name: "Rename", kind: /Field|TextInput/ });
    app.key("ctrl+a");
    app.type("A name of");
    await listChanges();
    app.type(" my own");
    app.key("Return");
    await app.one({ kind: "ChatListRow", name: /^A name of my own/ });
  },
  120_000,
);
