import { expect } from "bun:test";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Desktop } from "./desktop";
import { menuOf } from "./line";
import { until } from "./server";
import { world } from "./world";

/**
 * The first start of a version with one place at a time after one with workspaces and windows. The version before comes
 * from the package OMP_TEST_BEFORE names (0.2.957 has them); without it there is nothing to update from.
 */
const BEFORE = process.env.OMP_TEST_BEFORE;
if (BEFORE !== undefined) {
  spawnSync("dpkg", ["-x", BEFORE, "/before"]);
  process.env.PATH = `/before/usr/bin:${process.env.PATH}`;
}
const check = BEFORE === undefined ? () => {} : world({ size: [1600, 900], server: { files: {} } });

const row = (name: string) => ({ kind: "ChatListRow", name: new RegExp(`^${name}`) });
const state = (app: Desktop): string => join(app.root, "home/.local/state/omp-desktop");
const kept = (app: Desktop, start: string): string => {
  const file = readdirSync(state(app)).find((name) => name.startsWith(start));
  return file === undefined ? "" : readFileSync(join(state(app), file), "utf8");
};
async function write(app: Desktop, words: string): Promise<void> {
  await until("its box", async () => (await app.box()).focus === true);
  app.type(words);
  await until("the words", async () => (await app.box()).text === words);
}

check(
  "three workspaces of before become one place, and no words are lost",
  async ({ app, server }) => {
    for (const name of ["chat one", "chat two", "chat three"]) {
      app.key("ctrl+o");
      await app.one({ text: "What are we working on?" });
      await write(app, name);
      app.key("Return");
      await app.one({ kind: "Rich", text: "pong" }, 20_000);
      await app.settle();
      await menuOf(app, { kind: "ChatListRow", at: 0 });
      await app.press({ says: "Rename", top: true });
      await app.settle();
      app.key("ctrl+a");
      app.type(name);
      app.key("Return");
      await app.one(row(name));
    }
    app.key("ctrl+o");
    await write(app, "a chat not begun");
    await app.settle();
    // Its picture is not sent yet.
    await app.copyPicture(server.root);
    app.key("ctrl+v");
    await app.one({ name: /^Remove/ }, 10_000);
    await app.press(row("chat one"));
    await app.one({ kind: "Rich", text: "chat one" });
    await app.press(await app.box());
    await write(app, "half a thought");
    await app.press(row("chat two"));
    await app.one({ kind: "Rich", text: "chat two" });
    await app.settle();
    await Bun.sleep(1_500);
    await app.quit();
    const before = kept(app, "panes-");
    expect(before).not.toBe("");
    expect(kept(app, "places-")).toBe("");

    process.env.PATH = (process.env.PATH ?? "").replace("/before/usr/bin:", "");
    await app.start();
    await app.one({ kind: "Rich", text: "chat two" }, 20_000);
    app.picture("first-start");
    expect((await app.all({ text: "Workspaces" })).length).toBe(0);
    expect((await app.box()).text).toBe("");
    // The chat you were in before it is one step back.
    app.key("alt+Left");
    await app.one({ kind: "Rich", text: "chat one" });
    await until("its words", async () => (await app.box()).text === "half a thought");
    app.key("ctrl+o");
    await until("the chat not begun", async () =>
      /^a chat not begun/.test((await app.box()).text ?? ""),
    );
    await app.one({ name: /^Remove/ });
    app.picture("a-chat-not-begun");
    await app.press(await app.box());
    app.key("Return");
    await app.one({ kind: "Rich", text: "pong" }, 20_000);
    await app.settle();

    // The version before still starts from what it kept.
    expect(kept(app, "panes-")).toBe(before);
    await app.quit();
    process.env.PATH = `/before/usr/bin:${process.env.PATH}`;
    await app.start();
    await app.one({ text: "Workspaces" });
    await app.one({ kind: "Rich", text: "chat two" }, 20_000);
  },
  240_000,
);
