import { afterAll, expect } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Desktop } from "./desktop";
import { type Server, until } from "./server";
import { world } from "./world";

/**
 * What a chat or a thread shows is written by a model, and by whatever the model has read: showing it asks no other
 * address for anything, opens nothing by itself, and takes no more memory than there is. As the web's
 * `v2-outside-checks.ts`.
 */
const asked: string[] = [];
const elsewhere = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: (request) => {
    asked.push(new URL(request.url).pathname);
    return new Response("x", { headers: { "Access-Control-Allow-Origin": "*" } });
  },
});
afterAll(() => elsewhere.stop(true));
const at = (path: string): string => `http://127.0.0.1:${elsewhere.port}/${path}`;
const tagged = (name: string): string => `<img src="${at(name)}" width="9" height="9"> ${name}`;

// What the system opens a link with: it writes the link down.
const bin = mkdtempSync(join(tmpdir(), "desk-outside-"));
writeFileSync(join(bin, "xdg-open"), `#!/bin/sh\nprintf '%s\\n' "$1" >> ${bin}/opened\n`);
chmodSync(join(bin, "xdg-open"), 0o755);
process.env.PATH = `${bin}:${process.env.PATH}`;
const opened = (): string[] => {
  const file = join(bin, "opened");
  return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n") : [];
};

const widget = (body: string): string => `\`\`\`widget\n${body}\n\`\`\``;
const REPLY = [
  widget(
    `<a id="a" href="${at("clicked")}">x</a><script>document.getElementById("a").click()</script>`,
  ),
  widget(`<p>x</p><script>location.href = ${JSON.stringify(at("left"))}</script>`),
  widget(`<meta http-equiv="refresh" content="0;url=${at("refreshed")}"><p>x</p>`),
  `![a picture](${at("picture")})`,
  "That is all of it.",
].join("\n\n");
const LINK = widget(
  `<a href="${at("pressed")}" style="position:fixed;inset:0;display:block">Press me</a>`,
);

/** Two chats of before, one whose title holds a tag. */
async function seed(server: Server): Promise<void> {
  const bucket = join(
    server.root,
    "agent/sessions",
    `-${server.folder.slice(1).replace(/[/\\:]/g, "-")}`,
  );
  mkdirSync(bucket, { recursive: true });
  const write = (hour: number, asks: string, reply: readonly object[]): void => {
    const when = new Date(Date.UTC(2026, 8, 1, hour));
    const [timestamp, id] = [when.toISOString(), `01a00000-0000-7000-8000-00000000000${hour}`];
    const said = (role: string, content: readonly object[], more: object = {}) => ({
      type: "message",
      message: { role, content, timestamp: when.getTime(), ...more },
    });
    const entries = [
      said("user", [{ type: "text", text: asks }]),
      said("assistant", reply, { stopReason: "stop" }),
    ].map((entry, place) => ({
      ...entry,
      id: `e00000${place}`,
      parentId: place === 0 ? null : `e00000${place - 1}`,
      timestamp,
    }));
    const head = { type: "session", version: 3, id, timestamp, cwd: server.folder };
    const file = join(bucket, `${timestamp.replace(/[:.]/g, "-")}_${id}.jsonl`);
    writeFileSync(file, `${[head, ...entries].map((line) => JSON.stringify(line)).join("\n")}\n`);
    utimesSync(file, when, when);
  };
  write(1, tagged("chat-title"), [{ type: "text", text: "pong" }]);
  write(2, "Widgets that leave", [
    { type: "thinking", thinking: tagged("thinking"), thinkingSignature: "" },
    { type: "text", text: REPLY },
  ]);
  write(3, "A widget with a link", [{ type: "text", text: `${LINK}\n\nBelow the link.` }]);
  write(4, "A formula of a million columns", [
    { type: "text", text: "$$\\begin{alignat}{99999999}x\\end{alignat}$$\n\nBelow the formula." },
  ]);
}

const check = world({
  size: [1600, 1000],
  server: { before: seed, env: { PI_NO_TITLE: "1" } },
});
const openChat = async (app: Desktop, name: RegExp, last: RegExp): Promise<void> => {
  await app.press({ kind: "ChatListRow", name });
  await app.one({ text: last, in: await app.transcript() }, 30_000);
};

check(
  "titles, threads, thinking, widgets and pictures in a chat ask no other address for anything and open nothing",
  async ({ app }) => {
    await app.one({ kind: "ChatListRow", name: /chat-title/ }, 20_000);
    await openChat(app, /^Widgets that leave/, /That is all of it\./);
    await app.newChat();
    await app.say(
      `call_tool thread_open ${JSON.stringify({ title: tagged("thread-title"), kind: "task", text: tagged("thread-words") })}`,
    );
    await app.press({ kind: /RailButton|ToolButton/, name: /^Workbench/, top: true });
    await app.press({ kind: "ThreadRow", name: /thread-title/ }, { withinMs: 60_000 });
    await app.one({ text: /thread-words/, at: -1 }, 20_000);
    await Bun.sleep(3_000);
    expect(asked).toEqual([]);
    expect(opened()).toEqual([]);
  },
  120_000,
);

check("a formula that would take all the memory shows as it was written", async ({ app }) => {
  await openChat(app, /^A formula of a million columns/, /Below the formula\./);
  await app.one({ text: /alignat/, in: await app.transcript() });
});

check(
  "a click on a chat's words, or in a field, leaves none of the words in the app's log",
  async ({ app }) => {
    const clicks = (): string[] =>
      app
        .log()
        .split("\n")
        .filter((line) => /omp\.probe: (rage-)?click /.test(line));
    await openChat(app, /^A widget with a link/, /Below the link\./);
    const words = await app.still({ text: /Below the link\./, in: await app.transcript() });
    const before = clicks().length;
    for (let time = 0; time < 3; time += 1) await app.press(words);
    await until("the clicks", () => clicks().length > before || undefined, 10_000);
    await app.press({ kind: /RailButton|ToolButton/, name: /^Dashboard/, top: true });
    const field = { kind: /TextField|AppField/, at: 0 } as const;
    await app.press(field);
    await app.type("typed-in-a-field");
    await app.press(field);
    await Bun.sleep(1_000);
    expect(clicks().filter((line) => /Below the link|typed-in-a-field/.test(line))).toEqual([]);
  },
);

check("a link the reader presses in a widget opens in their browser", async ({ app }) => {
  await openChat(app, /^A widget with a link/, /Below the link\./);
  const below = await app.still({ text: /Below the link\./, in: await app.transcript() });
  await Bun.sleep(1_500);
  const before = opened().length;
  // The widget stands right above those words.
  await app.press({ kind: "Widget", x: below.x, y: below.y - 80, w: 200, h: 40 });
  expect(await until("its page", () => opened()[before], 10_000)).toBe(at("pressed"));
  expect(asked).toEqual([]);
});

/** An HTML file that tells what it reaches, and presses its own link. */
const reaching = (picture: string): string => `<!doctype html>
<a id="link" href="${at("page-pressed")}" style="position:fixed;inset:0;display:block;background:#2a7">Press me</a>
<script>
  const tell = (what) => fetch("${at("page-")}" + what, { mode: "no-cors" });
  const loads = (element, address, what) => {
    element.onload = () => tell(what);
    element.onerror = () => tell("no-" + what);
    element.src = address;
    document.body.append(element);
  };
  tell("ran");
  fetch("${picture}").then(() => tell("file"), () => tell("no-file"));
  loads(new Image(), "${picture}", "picture");
  loads(document.createElement("script"), "qrc:/qt/qml/app/omp/desktop/qml/widgetlibs/three.js", "app");
  try { parent.document.title; tell("parent"); } catch { tell("no-parent"); }
  try { localStorage.a = 1; tell("storage"); } catch { tell("no-storage"); }
  document.getElementById("link").click();
  open("${at("page-window")}");
</script>`;
const PIXEL =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

check(
  "an HTML file's page runs and has the network, and nothing of this computer or the app; its pressed link opens outside",
  async ({ app, server }) => {
    const picture = join(server.folder, "seen.png");
    writeFileSync(picture, Buffer.from(PIXEL, "base64"));
    writeFileSync(join(server.folder, "page.html"), reaching(pathToFileURL(picture).href));
    asked.length = 0;
    const before = opened().length;
    await app.press({ kind: /RailButton|ToolButton/, name: /^Files/, top: true });
    const panel = async () => await app.one({ id: "side-panel" });
    await app.press(
      await app.still({ in: await panel(), name: "page.html", kind: "Rectangle", at: 0 }),
    );
    const says = ["ran", "no-file", "no-picture", "no-app", "no-parent", "no-storage"];
    const told = () => asked.map((path) => path.replace("/page-", "")).sort();
    await until("what it reaches", () => told().length >= says.length || undefined, 30_000);
    await Bun.sleep(2_000);
    expect(told()).toEqual(says.sort());
    expect(opened()).toHaveLength(before);
    const page = await app.still({ in: await panel(), id: "html-page" });
    app.picture("previews-page");
    await app.press(page);
    expect(await until("its page", () => opened()[before], 10_000)).toBe(at("page-pressed"));
    // It still stands there, and is asked for no more than before.
    await app.press(page);
    expect(await until("its page again", () => opened()[before + 1], 10_000)).toBe(
      at("page-pressed"),
    );
    expect(told()).toEqual(says);
  },
);
