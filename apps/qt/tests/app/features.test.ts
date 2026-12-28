import { expect } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Desktop, Item, Which } from "./desktop";
import { chatFiles, menuOf, saidOnServer, USUAL } from "./line";
import { until } from "./server";
import { world } from "./world";

/** What a person does with chats and messages, as the web's own tests check it. */
const check = world({ size: [1600, 900] });

const SEND: Which = { id: "send-button", name: "Send" };
const rows = (app: Desktop, name: RegExp): Promise<Item[]> =>
  app.all({ kind: "ChatListRow", name });
const clipboard = (): string =>
  spawnSync("xclip", ["-o", "-selection", "clipboard"], { encoding: "utf8", timeout: 5_000 })
    .stdout;
const inChat = async (app: Desktop, text: string | RegExp): Promise<Which> => ({
  text,
  in: await app.transcript(),
});
/** A new chat in which omp has answered `words`. */
async function chatOf(app: Desktop, words: string): Promise<void> {
  await app.newChat();
  await app.say(words);
  await app.one(await inChat(app, "pong"), 30_000);
  await app.one(SEND, 20_000);
}

check(
  "a chat is renamed in its row: Escape leaves it, Enter keeps it, also after a start",
  async ({ app }) => {
    await chatOf(app, "to be renamed");
    const open = async (name: RegExp): Promise<void> => {
      await menuOf(app, { kind: "ChatListRow", name, at: 0 });
      await app.press({ says: "Rename", top: true });
      await until(
        "its field",
        async () => (await app.all({ name: "Rename", kind: /Field|TextInput/ }))[0]?.focus === true,
      );
      app.key("ctrl+a");
    };
    const first = /^(?:to be renamed|Fake chat title marker)/;
    await open(first);
    app.type("not this");
    app.key("Escape");
    await app.one({ kind: "ChatListRow", name: first });
    await open(first);
    app.type("My own name");
    app.key("Return");
    await app.one({ kind: "ChatListRow", name: /^My own name/ });
    await Bun.sleep(2_000);
    await app.quit();
    await app.start();
    await app.one({ kind: "ChatListRow", name: /^My own name/ });
  },
);

check(
  "a chat is deleted after a question: its row and its window go, and it stays gone",
  async ({ app, server }) => {
    await chatOf(app, "to be deleted");
    const row = /^(?:to be deleted|Fake chat title marker)/;
    await menuOf(app, { kind: "ChatListRow", name: row, at: 0 });
    await app.press({ says: /^Delete/, top: true });
    await app.one({ text: "Delete this chat?" });
    app.key("Escape");
    await app.gone({ text: "Delete this chat?" });
    expect((await rows(app, row)).length).toBe(1);
    await menuOf(app, { kind: "ChatListRow", name: row, at: 0 });
    await app.press({ says: /^Delete/, top: true });
    await app.press({ says: "Delete", kind: /Button/, top: true });
    await app.gone({ kind: "ChatListRow", name: row });
    await app.gone({ kind: "Rich", text: "to be deleted" });
    await until("the server to delete it", () => saidOnServer(server, "to be deleted") === 0);
    await app.quit();
    await app.start();
    // Its first frame shows the chats this computer keeps, before the server's list is read.
    await app.one({ kind: "ChatListRow", name: /^My own name/ });
    expect((await rows(app, row)).length).toBe(0);
  },
);

check("Pin keeps a chat at the top, in a section of its own", async ({ app }) => {
  const row = await app.still({ kind: "ChatListRow", name: /^My own name/ });
  app.move(row.x + 40, row.y + row.h / 2);
  await app.press({ name: /^Pin/, in: row, at: 0 });
  await app.one({ text: "Pinned", in: await app.one({ id: "chat-list" }) });
  const pinned = await app.still({ kind: "ChatListRow", name: /^My own name/ });
  app.move(pinned.x + 40, pinned.y + pinned.h / 2);
  await app.press({ name: /^Unpin/, in: pinned, at: 0 });
  await app.gone({ text: "Pinned", in: await app.one({ id: "chat-list" }) });
});

check(
  "Edit takes a message back into the box, and what is sent instead goes on from there",
  async ({ app, server }) => {
    await chatOf(app, "the first words");
    await app.say("the wrong words");
    await until(
      "two answers",
      async () => (await app.all(await inChat(app, "pong"))).length === 2,
      30_000,
    );
    await app.one(SEND, 20_000);
    const wrong = await app.still(await inChat(app, "the wrong words"));
    app.move(wrong.x + wrong.w / 2, wrong.y + wrong.h / 2);
    await app.press({ name: "Edit this message", at: -1 });
    await until("the words in the box", async () => (await app.box()).text === "the wrong words");
    await app.gone(await inChat(app, "the wrong words"));
    app.key("ctrl+a");
    app.type("the right words");
    app.key("Return");
    await app.one(await inChat(app, "the right words"));
    await until(
      "its answer",
      async () => (await app.all(await inChat(app, "pong"))).length === 2,
      30_000,
    );
    await app.gone(await inChat(app, "the wrong words"));
    expect(saidOnServer(server, "the right words")).toBe(1);
  },
);

check("a click in the message box is written down as the box's", async ({ app }) => {
  await app.press(await app.box());
  await until("its line", () =>
    /omp\.probe: click .*"name":"Message"/.test(app.log().slice(-2_000)),
  );
});

check(
  "a message's Copy and a code block's Copy put exactly that on the clipboard",
  async ({ app }) => {
    const said = await app.still(await inChat(app, "the right words"));
    app.move(said.x + said.w / 2, said.y + said.h / 2);
    await app.press({ name: "Copy this message", at: -1 });
    await until("the message on the clipboard", () => clipboard() === "the right words", 5_000);
    await app.newChat();
    await app.say("stream_code");
    // Written whole: the last piece of a reply makes its block, and the button on it, anew.
    await app.one({ text: /sum\(\[1, 2, 3\]\)/ }, 40_000);
    await app.one(SEND, 40_000);
    await app.settle();
    const block = await app.still({ kind: "CodeBlock", in: await app.transcript(), at: 0 });
    const seen = block.seen ?? block;
    app.move(seen.x + seen.w / 2, seen.y + seen.h / 2);
    await app.press({ says: "Copy", in: block, at: 0 });
    await until("the code on the clipboard", () => clipboard() !== "the right words", 5_000);
    expect(clipboard()).not.toContain("```");
    expect(clipboard().length).toBeGreaterThan(10);
  },
);

check(
  "a request that fails says why once, and Retry asks again",
  async ({ app }) => {
    await app.newChat();
    await app.say("provider_failure_long");
    const failure = { text: "The request failed" };
    await app.one(failure, 60_000);
    expect((await app.all(failure)).length).toBe(1);
    await app.press({ says: /^Retry/, kind: /Button/, at: -1 });
    // Tried again it is the same row, counting up, and the press leaves no row of its own.
    await app.one({ text: "The request failed 2 times" }, 60_000);
    expect(await app.all({ text: /^The request failed/, kind: "Label" })).toHaveLength(1);
    expect(await app.all({ name: "Dismiss", in: await app.transcript() })).toEqual([]);
    // Nothing of it went back into the box.
    expect((await app.box()).text).toBe("");
  },
  180_000,
);

check(
  "what a command printed three times is one row, and closed it stays closed when the chat opens again",
  async ({ app }) => {
    await chatOf(app, "a chat with a command");
    const said = { text: /nothing to retry/i };
    for (let time = 0; time < 3; time += 1) {
      await app.press(await app.box());
      app.type("/retry");
      await until("the words", async () => (await app.box()).text === "/retry");
      // The first Enter takes it from the menu.
      app.key("Return", "Return");
      await app.one(said, 20_000);
      await app.settle();
    }
    expect(await app.all(said)).toHaveLength(1);
    // It comes back while nobody closed it.
    await app.quit();
    await app.start();
    await app.one(said, 20_000);
    await app.settle();
    expect(await app.all(said)).toHaveLength(1);
    await app.press({ name: "Dismiss" });
    await app.gone(said);
    await Bun.sleep(500);
    await app.quit();
    await app.start();
    await app.one({ kind: "Rich", text: "pong" }, 20_000);
    await Bun.sleep(2_000);
    expect(await app.all(said)).toEqual([]);
  },
  120_000,
);

check(
  "a picture in a chat opens large; Escape and a click beside it close it",
  async ({ app, server }) => {
    await app.newChat();
    await app.copyPicture(server.root);
    await app.press(await app.box());
    app.key("ctrl+v");
    await app.one({ name: /^Remove Image 1/ }, 20_000);
    app.key("ctrl+End");
    app.type(" look at this");
    app.key("Return");
    await app.one(SEND, 40_000);
    const viewer = { kind: "PopupItem" };
    for (const close of ["Escape", "beside"]) {
      await app.press({ name: "Image 1", in: await app.transcript() });
      await app.one(viewer);
      await app.settle();
      // Twice its own size: it is a small one.
      const shown = (await app.all({ name: "Image 1", in: await app.one(viewer) })).at(-1);
      expect(shown?.w).toBeCloseTo(480, -1);
      if (close === "Escape") app.key("Escape");
      else await app.press({ kind: "Rectangle", x: 20, y: 700, w: 4, h: 4 });
      await app.gone(viewer);
    }
  },
);

check(
  "text of more than 50,000 characters pasted into the box goes as a file, a character less stays words",
  async ({ app, server }) => {
    await app.newChat();
    await app.press(await app.box());
    const long = "a line of a long log\n".repeat(2_381);
    app.copyText(long.slice(0, 50_000));
    app.key("ctrl+v");
    await until("the words", async () => (await app.box()).text === long.slice(0, 50_000));
    expect(await app.all({ name: "Attachments" })).toEqual([]);
    app.key("ctrl+a", "BackSpace");
    app.copyText(long.slice(0, 50_001));
    app.key("ctrl+v");
    await app.one({ text: /^pasted-text\.txt/ });
    expect((await app.box()).text).toBe("");
    app.type("what went wrong here");
    app.key("Return");
    await app.one(await inChat(app, "pong"), 40_000);
    await until("it to arrive", () => saidOnServer(server, "what went wrong here") === 1);
    expect(saidOnServer(server, "pasted-text.txt")).toBe(1);
    expect(saidOnServer(server, "a line of a long log")).toBe(0);
  },
  90_000,
);

check(
  "a paste of 12 MB goes in as a file, and the window does not stand still for it",
  async ({ app }) => {
    await app.newChat();
    app.copyText("a line of a long log\n".repeat(600_000));
    await app.press(await app.box());
    const stood = await app.pause(async () => {
      app.key("ctrl+v");
      await app.one({ text: /^pasted-text\.txt/ }, 30_000);
    });
    expect(stood).toBeLessThan(200);
    await app.press({ name: /^Remove pasted-text/ });
  },
  90_000,
);

check(
  "a heavy photo goes as a light copy, and its marker says the copy's size",
  async ({ app, server }) => {
    await app.newChat();
    const photo = join(server.root, "wide.jpg");
    spawnSync("convert", ["-size", "3200x1800", "plasma:fractal", "-quality", "97", photo]);
    app.copyFile(photo);
    await app.press(await app.box());
    app.key("ctrl+v");
    await app.one({ name: /^Remove Image 1/ }, 20_000);
    app.key("ctrl+End");
    app.type("a wide one");
    app.key("Return");
    await app.one(await inChat(app, "pong"), 40_000);
    await until("omp's copy", () => saidOnServer(server, "[Image #1, 2560x1440] a wide one") === 1);
    // It is there once: the message on its way gave its place to omp's.
    expect((await app.all(await inChat(app, /a wide one/))).length).toBe(1);
  },
  90_000,
);

check(
  "what stands in a chat's box is there after the app was killed: a picture, a file and words, and they go together",
  async ({ app, server }) => {
    await chatOf(app, "a chat to come back to");
    await app.press(await app.box());
    app.copyFile(`${server.folder}/README.md`);
    app.key("ctrl+v");
    await app.one({ text: /^\d+ B$/ });
    await app.copyPicture(server.root);
    app.key("ctrl+v");
    await app.one({ name: "Remove Image 1" }, 20_000);
    app.type("with all three");
    await until("the words", async () => /with all three$/.test((await app.box()).text ?? ""));
    await Bun.sleep(1_000);
    await app.quit("SIGKILL");
    // Another file while the app is away: this one was not up when it is killed again.
    const big = join(server.root, "big.log");
    // On a slow line a smaller one is not up either, and goes up within the test.
    const size = USUAL.bytesPerSecond < 1e7 ? 2 : 95;
    spawnSync("truncate", ["-s", `${size}M`, big]);
    await app.start();
    await app.one({ name: "Remove Image 1" });
    await app.one({ name: "Remove README.md" });
    await app.press(await app.box());
    app.copyFile(big);
    app.key("ctrl+v");
    await app.one({ name: "Remove big.log" });
    await app.quit("SIGKILL");
    await app.start();
    await app.one({ text: "Not uploaded" });
    app.picture("box-back");
    await app.press(await app.box());
    app.key("Return");
    await app.one({
      text: /^big\.log is not uploaded: It was not uploaded yet when the app closed/,
    });
    await app.press({ says: "Try again" });
    await app.gone({ text: "Not uploaded" });
    await app.one({ text: `${size}.0 MB` }, 60_000);
    await app.press({ name: "Remove big.log" });
    await app.press(await app.box());
    app.key("Return");
    await app.gone({ name: "Attachments" });
    await until("it to arrive", () => saidOnServer(server, "with all three") === 1, 40_000);
    const said = chatFiles(server)
      .flatMap(({ text }) => text.split("\n"))
      .find((line) => line.includes("with all three") && line.includes('"role":"user"'));
    expect(said).toContain('"type":"image"');
    expect(said).toContain("local://README.md");
    // Sent, nothing of it is kept.
    await app.quit();
    await app.start();
    await app.one(SEND, 20_000);
    expect(await app.all({ name: "Attachments" })).toEqual([]);
    expect(existsSync(join(app.root, "home/.local/state/omp-desktop/boxes/boxes.json"))).toBe(
      false,
    );
  },
  180_000,
);

/** A second of a tone as a WAV file; one whose app was killed says no length. */
function sound(whole: boolean): Buffer {
  const words = Buffer.alloc(32_000);
  for (let at = 0; at < 16_000; at += 1)
    words.writeInt16LE(Math.round(8_000 * Math.sin(at / 6)), at * 2);
  const head = Buffer.alloc(44);
  head.write("RIFF", 0);
  head.writeUInt32LE(whole ? 32_036 : 0, 4);
  head.write("WAVEfmt ", 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(16_000, 24);
  head.writeUInt32LE(32_000, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write("data", 36);
  head.writeUInt32LE(whole ? 32_000 : 0, 40);
  return Buffer.concat([head, words]);
}

check(
  "a recording the app was killed in goes to the server at the next start, the part being recorded too",
  async ({ app, server }) => {
    await app.quit();
    // As a killed app leaves it: one part not sent, and one the microphone was still writing.
    const voice = join(app.root, "home/.local/state/omp-desktop/voice");
    mkdirSync(voice, { recursive: true });
    const [first, second] = ["omp-voice-1-1.wav", "omp-voice-1-2.wav"].map((name) =>
      join(voice, name),
    ) as [string, string];
    writeFileSync(first, sound(true));
    writeFileSync(second, sound(false));
    writeFileSync(join(voice, "omp-voice-1-3.wav"), sound(true));
    const recording = "qt-killed-1";
    const startedAt = Date.now() - 60_000;
    const name = server.origin.replace(/[^A-Za-z0-9.]/g, "_");
    writeFileSync(
      join(voice, `${name}.json`),
      JSON.stringify({
        jobs: [{ recording, startedAt, index: 0, url: `file://${first}` }],
        now: {
          recording,
          startedAt,
          place: "reply:t1",
          index: 1,
          url: `file://${second}`,
          over: false,
          cancelled: false,
          send: false,
        },
      }),
    );
    await app.start();
    const kept = join(server.root, "data/voice", recording);
    await until("the whole recording", () => existsSync(join(kept, "audio.wav")), 30_000);
    // Both parts, a second each.
    expect(Bun.file(join(kept, "1.wav")).size).toBe(32_044);
    expect(readFileSync(join(kept, "1.wav")).readUInt32LE(40)).toBe(32_000);
    await until("nothing left here", () => readdirSync(voice).length === 0, 10_000);
  },
  90_000,
);

check("a picture over 10 MB goes with the message as its light copy", async ({ app, server }) => {
  await chatOf(app, "a chat for a big picture");
  await app.copyPicture(server.root, "3400x2200");
  expect(Bun.file(join(server.root, "copied.png")).size).toBeGreaterThan(10 * 1024 * 1024);
  await app.press(await app.box());
  app.key("ctrl+v");
  await app.one({ name: "Remove Image 1" }, 20_000);
  await until("its marker", async () => /\[Image #1/.test((await app.box()).text ?? ""));
  app.key("ctrl+End");
  app.type("how does it look");
  app.key("Return");
  await until("it to arrive", () => saidOnServer(server, "how does it look") === 1, 40_000);
  const said = chatFiles(server)
    .flatMap(({ text }) => text.split("\n"))
    .find((line) => line.includes("how does it look") && line.includes('"role":"user"'));
  expect(said).toContain('"mimeType":"image/webp"');
});

check("/pause holds a chat: what is sent waits, and Resume lets it go", async ({ app, server }) => {
  await chatOf(app, "before the pause");
  await app.say("/pause ");
  await app.one({ text: "Paused" });
  await app.say("held words");
  await Bun.sleep(3_000);
  expect(saidOnServer(server, "held words")).toBe(0);
  await app.press({ says: "Resume", at: -1 });
  await until("it to go", () => saidOnServer(server, "held words") === 1, 20_000);
  await app.gone({ text: "Paused" });
});

check("a goal shows over the box until it is dropped", async ({ app }) => {
  await app.newChat();
  await app.say("/goal reach the end");
  const chip = { kind: "GoalChip" };
  await app.one(chip, 20_000);
  await app.press(chip);
  await app.one({ text: /reach the end/, top: true });
  await app.press({ says: "Drop", top: true });
  await app.gone(chip, 20_000);
});

check(
  "a side question is answered in its panel, and the chat goes on without it",
  async ({ app, server }) => {
    await chatOf(app, "beside a question");
    await app.say("/btw what is this for");
    await app.one(
      { text: /what is this for/, in: await app.one({ id: "side-panel" }, 20_000) },
      20_000,
    );
    await app.one({ text: /pong/, in: await app.one({ id: "side-panel" }) }, 30_000);
    expect((await app.all(await inChat(app, /what is this for/))).length).toBe(0);
    expect(saidOnServer(server, "/btw")).toBe(0);
    app.key("ctrl+alt+b");
    await app.gone({ id: "side-panel" });
  },
);

/** An agent the chat waits for: its step is done once the agent is. */
function waitedFor(server: { readonly root: string }): void {
  const agents = join(server.root, "workspace/.omp/agents");
  mkdirSync(agents, { recursive: true });
  writeFileSync(
    join(agents, "fgprobe.md"),
    "---\nname: fgprobe\ndescription: Runs one step.\nblocking: true\n---\nDo the assignment.\n",
  );
}

check(
  "a step opened just as its reply ends shows its text",
  async ({ app, server }) => {
    waitedFor(server);
    const link = { name: /^Open the agent IntentProbe/ };
    // The chat's end is read again then: with the step read between two draws it said "Reading…" for good, in one round
    // of five.
    for (let after = 0; after < 400; after += 40) {
      await app.newChat();
      await app.say("spawn_foreground_intent 1");
      await app.one(SEND, 90_000);
      await Bun.sleep(after);
      const head = { kind: "Head", name: /^task / };
      await app.press(head);
      await app.one(link, 8_000);
      // The test's provider gives each call the same id, by which the app knows an open step: closed again for the next.
      await app.press(head);
      await app.gone(link);
    }
  },
  240_000,
);

check(
  "an agent's name in the step that started it opens that agent",
  async ({ app, server }) => {
    waitedFor(server);
    await app.newChat();
    await app.say("spawn_foreground_intent 3");
    await app.one(SEND, 90_000);
    await app.settle();
    const agent = { name: /^Open the agent IntentProbe/ };
    // The provider gives each call the same id, so the step may be open from the check before, its text on the way.
    const open = [...(await app.all(agent)), ...(await app.all({ text: "Reading…" }))];
    if (open.length === 0) await app.press({ kind: "Head", name: /^task / });
    await app.press(agent);
    const view = await app.one({ id: "helper-view", name: /^IntentProbe/ });
    await app.one({ text: /intent-child-done/, in: view }, 30_000);
    app.key("Escape");
    await app.gone({ id: "helper-view" });
  },
  180_000,
);

check("omp's to-do list stands over the box and opens whole", async ({ app }) => {
  await app.newChat();
  await app.say("make_todos");
  const chip = { text: /^0\/2$|^0\/2 / };
  await app.one(chip, 30_000);
  await app.one(SEND, 20_000);
  await app.press(chip);
  await app.one({ text: "Write the thing", top: true });
  await app.one({ text: "Test the thing", top: true });
  app.key("Escape");
  await app.gone({ text: "Test the thing", kind: "Label", top: true });
});

check(
  "a file is attached, its chip stands in the box, and the model gets it",
  async ({ app, server }) => {
    await app.newChat();
    await app.press(await app.box());
    app.copyFile(`${server.folder}/README.md`);
    app.key("ctrl+v");
    await app.one({ name: "Attachments" });
    await app.one({ name: /^Remove README/ });
    app.type("read_attached_file");
    app.key("Return");
    await app.one(await inChat(app, /README\.md/), 20_000);
    await app.one(SEND, 40_000);
    await app.gone({ name: "Attachments" });
  },
);
