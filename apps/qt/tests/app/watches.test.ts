import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import type { Desktop, Item, Which } from "./desktop";
import { need, type Server, serverHas, until } from "./server";
import { world } from "./world";

// A server from before them has no section for watches and nothing here to do.
const check = serverHas("/watches/command")
  ? world({ size: [1600, 900] })
  : (name: string) => test.skip(name, () => undefined);

/** `omp-app watch …`, as a chat calls it. */
const watch = (server: Server, ...args: string[]): string => {
  const { stdout, stderr, status } = spawnSync(
    join(need("OMP_TEST_SERVER"), "usr/bin/omp-app"),
    ["watch", ...args],
    { env: server.env, cwd: server.folder, encoding: "utf8" },
  );
  if (status !== 0) throw new Error(`${stdout}${stderr}`);
  return stdout;
};
/** Settings, App, down to its Watches. */
const section = async (app: Desktop): Promise<Item> => {
  const sheet = await app.one({ id: "settings-sheet" });
  // Down to it, and up again where it came once it was read, above what is in view by then.
  for (let turn = 0; turn < 30; turn += 1) {
    const found = (await app.all({ id: "watches" }))[0];
    if (found !== undefined && found.y + 160 < sheet.y + sheet.h) return found;
    app.wheel(sheet, turn < 15 ? 3 : -3);
    await app.settle(1_000);
  }
  throw new Error("no Watches in the settings");
};

check("what the server watches stands in the settings, and is stopped there", async (where) => {
  const { app, server } = where;
  app.key("ctrl+comma");
  await app.press({
    kind: "ItemDelegate",
    name: "App",
    in: await app.one({ id: "settings-sheet" }),
  });
  await app.one({ text: "Nothing is watched.", in: await section(app) });

  // One added elsewhere comes in while the section stands open.
  watch(server, "add", "new-cert", "--for", "the new certificate", "--every", "10m", "--", "false");
  watch(server, "add", "guard", "--for", "the door", "--", "sleep", "600");
  await app.one({ text: "the new certificate" }, 10_000);
  await app.one({ text: /Looks every 10 min, last / }, 10_000);
  await app.one({ text: /Runs since .* · .*guard/ }, 10_000);
  await app.settle();
  app.picture("watches");

  const stop: Which = { name: "Stop the door" };
  await app.press(stop);
  await app.gone(stop, 1_000);
  await until("it stopped on the server", () => !watch(server, "list").includes("guard"), 10_000);
  expect((await app.all({ text: "the new certificate" })).length).toBe(1);

  // Stopped elsewhere, it goes here too.
  watch(server, "stop", "new-cert");
  await app.one({ text: "Nothing is watched." }, 10_000);
});

check(
  "its thread opens from its line, in the chat that asked for it",
  async ({ app, server }) => {
    await app.press({ name: "Close", in: await app.one({ id: "settings-sheet" }) });
    await app.newChat();
    const opening = { title: "The long build", kind: "task", text: "Wait for it." };
    await app.say(`call_tool thread_open ${JSON.stringify(opening)}`);
    const said = await app.one(
      { text: /tool said: Opened thread/, in: await app.transcript() },
      40_000,
    );
    const id = /Opened thread ([a-z0-9]+)/.exec(said.text ?? "")?.[1] ?? "";
    watch(server, "add", "build", "--for", "the build", "--thread", id, "--", "sleep", "600");
    // Another chat is in front.
    await app.newChat();
    await app.say("ping");
    await app.gone({ text: /tool said: Opened thread/ });

    app.key("ctrl+comma");
    await section(app);
    await app.press({ name: "Open the thread of the build" });
    await app.gone({ id: "settings-sheet" });
    await app.one({ kind: "TextArea", name: "Write in the thread" });
    await app.one({ text: "The long build", in: await app.one({ id: "side-panel" }) });
    await app.one({ text: /tool said: Opened thread/, in: await app.transcript() });
    watch(server, "stop", "build");
  },
  90_000,
);

check("a search in the settings leads to the watches and to the agents", async ({ app }) => {
  app.key("ctrl+comma");
  for (const [words, there] of [
    ["watches", { id: "watches" }],
    ["jobs at work", { name: "Jobs at work at once", kind: "Picker" }],
  ] as const) {
    await app.press({ name: "Search settings", kind: "Field" });
    app.key("ctrl+a");
    app.type(words);
    await app.settle();
    app.key("Return");
    await app.settle(2_000);
    const sheet = await app.one({ id: "settings-sheet" });
    const found = await app.one(there, 5_000);
    expect(found.y).toBeLessThan(sheet.y + sheet.h);
    expect(found.y).toBeGreaterThan(sheet.y - 1);
  }
});
