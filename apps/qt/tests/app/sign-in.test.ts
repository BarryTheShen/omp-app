import { expect } from "bun:test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Desktop, Which } from "./desktop";
import { type Server, serverHas, until } from "./server";
import { world } from "./world";

// Beside the fake model, where `OMP_TEST_PROVIDER` is.
type StandIn = typeof import("../../../../packages/server/test/fake-provider/stand-in-sign-in");
const { SIGNED_OUT_TURN, STAND_IN_EXTENSION, withStandIn } = (await import(
  join(dirname(process.env.OMP_TEST_PROVIDER ?? ""), "stand-in-sign-in.ts")
)) as StandIn;

/**
 * Chats whose provider is signed out (the web's `v2-signed-out.spec.ts`): what they say, Sign in with the provider's page
 * live from the server's own browser, and the stopped turn that goes on by itself. The provider's sign-in ends on the
 * server's own computer, as Claude's does.
 */
async function seed(server: Server): Promise<void> {
  const agent = join(server.root, "agent");
  await mkdir(join(agent, "extensions"), { recursive: true });
  await writeFile(join(agent, "extensions/sign-in.ts"), STAND_IN_EXTENSION);
  // The fake model's settings leave omp's own folders out, and with them the extension.
  const config = join(agent, "config.yml");
  const settings = await readFile(config, "utf8");
  await writeFile(config, settings.replace(/^\s*- native\n/m, ""));
  const models = join(agent, "models.yml");
  await writeFile(models, withStandIn(await readFile(models, "utf8")));
  const bucket = join(agent, "sessions", `-${server.folder.slice(1).replace(/[/\\:]/g, "-")}`);
  await mkdir(bucket, { recursive: true });
  const usage = {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };
  for (const [at, words] of ["Say hello", "Wave hello", "Nod hello"].entries()) {
    const id = `01a33333-0000-7000-8000-00000000000${at + 3}`;
    const when = Date.UTC(2026, 9, 3, 0, 0, at);
    const stamp = new Date(when).toISOString();
    const lines = [
      { type: "session", version: 3, id, timestamp: stamp, cwd: server.folder },
      { type: "model_change", id: "e0", parentId: null, model: SIGNED_OUT_TURN.model },
      {
        type: "message",
        id: "e1",
        parentId: "e0",
        message: { role: "user", timestamp: when, content: [{ type: "text", text: words }] },
      },
      {
        type: "message",
        id: "e2",
        parentId: "e1",
        message: {
          role: "assistant",
          timestamp: when + 1,
          content: [],
          api: "openai-completions",
          provider: "stand-in",
          model: "fake-model",
          usage,
          stopReason: "error",
          errorMessage: SIGNED_OUT_TURN.error,
        },
      },
    ].map((line) => JSON.stringify({ timestamp: stamp, ...line }));
    await writeFile(
      join(bucket, `${stamp.replace(/[:.]/g, "-")}_${id}.jsonl`),
      `${lines.join("\n")}\n`,
    );
  }
}

const check = world({
  size: [1600, 1000],
  server: {
    before: seed,
    env: {
      OMP_APP_BROWSER_PORT: "0",
      OMP_APP_BROWSER_NO_SANDBOX: "1",
      OMP_APP_CHROME: process.env.OMP_TEST_CHROME ?? "",
    },
  },
});

const ROW: Which = { id: "signed-out" };
const openChat = async (app: Desktop, words: string): Promise<void> => {
  await app.press({ kind: "ChatListRow", name: new RegExp(`^${words}`) });
  await app.one({ text: words, in: await app.transcript() }, 30_000);
};

check(
  "a chat nobody is signed in for says so, and Sign in shows the provider's page live: the stopped turn goes on",
  async ({ app }) => {
    await openChat(app, "Say hello");
    const row = await app.one(ROW, 60_000);
    await app.one({ text: "stand-in is signed out", in: row });
    await app.press({ name: "Sign in", in: row });
    await app.one({ text: "Sign in to Stand-in" }, 60_000);
    await app.one({ name: "Cancel" });
    // The other way is one press away: the page for this computer's browser, and the box its address goes in.
    await app.press({ name: "Use this device's browser instead" });
    await app.one({ name: "Open the sign-in page" });
    await app.one({ name: "Your answer" });

    await app.press({ name: "Sign in here" });
    await app.one({ text: /^127\.0\.0\.1:\d+$/ }, 60_000);
    // The page's one field takes the upper half of it, and its button the lower.
    const page = await app.one({ name: "Page: Approve" }, 30_000);
    await until(
      "its picture",
      async () => (await app.all({ text: "Drawing the page…" })).length === 0,
      30_000,
    );
    await Bun.sleep(1_000);
    await app.press({ ...page, h: page.h / 2 });
    app.type("good-");
    await app.press({ name: "Type into the page" });
    app.type("code");
    app.key("Return");
    await app.one({ text: "Signed in to stand-in." }, 60_000);
    await app.gone({ name: "Page: Approve" });
    await app.one({ text: "The chat stopped here: stand-in is signed out." }, 60_000);
    await app.one({ text: "pong", in: await app.transcript() }, 60_000);
    expect(await app.all(ROW)).toEqual([]);
  },
  240_000,
);

check(
  "signed in from one chat, another that stopped for it says so and has Go on",
  async ({ app }) => {
    await openChat(app, "Wave hello");
    const row = await app.one(ROW, 60_000);
    await app.one({ text: "This chat stopped while stand-in was signed out", in: row }, 30_000);
    expect(await app.all({ name: "Sign in", in: row })).toEqual([]);
    await app.press({ name: "Go on", in: row });
    await app.one({ text: "pong", in: await app.transcript() }, 60_000);
    await app.gone(ROW);
  },
  120_000,
);

/** Signs in on the provider's page, live from the server's own browser, whose field takes `code`. */
async function signInHere(app: Desktop, code: string): Promise<void> {
  // In Settings the chat behind them asks the same.
  await app.press({ name: "Sign in here", top: true }, { withinMs: 60_000 });
  const page = await app.one({ name: "Page: Approve" }, 60_000);
  await app.gone({ text: "Drawing the page…" }, 30_000);
  await Bun.sleep(1_000);
  await app.press({ ...page, h: page.h / 2 });
  app.type(code);
  app.key("Return");
  await app.gone({ name: "Page: Approve" }, 60_000);
}

check(
  "a sign-in that ends within days says so in its chats and in Settings, and is made again there",
  async ({ app }) => {
    // A server that says when a sign-in ends.
    if (!serverHas("sign-in-resume.json")) return;
    const soon: Which = { id: "sign-in-soon", name: "stand-in's sign-in" };
    const providers = async (): Promise<void> => {
      app.key("ctrl+comma");
      await app.press({ id: "settings-tab-providers" });
    };
    // A sign-in from before, without an end, would go on.
    await providers();
    await app.press({ name: "Sign out API key #1" });
    await app.press({ name: "Sign out", top: true });
    await app.one({ text: "No provider is signed in." }, 30_000);
    app.key("Escape");
    await openChat(app, "Nod hello");
    await app.press({ name: "Sign in", in: await app.one(ROW, 60_000) });
    await signInHere(app, "soon-code");
    await app.one({ text: "pong", in: await app.transcript() }, 60_000);

    const strip = await app.one(soon, 30_000);
    await app.one({
      name: "stand-in's sign-in ends in 2 days. Its chats stop then.",
      in: strip,
    });
    app.picture("sign-in-soon");
    // Its page is the chat's question, as any sign-in's; given up, the words are back.
    await app.press({ name: "Sign in again", in: strip });
    await app.one({ text: "Sign in to Stand-in" }, 60_000);
    await app.gone(soon);
    await app.press({ name: "Cancel" });
    await app.one(soon, 30_000);
    // The strip comes back while the card still closes, and moves down with it.
    await app.one({ name: "Sign in again", in: await app.still(soon) });
    // Put off, it stays away over a start, until the day before.
    await app.press({ name: "Later", in: await app.still(soon) });
    await app.gone(soon);
    await app.quit();
    await app.start();
    await app.one({ text: "Nod hello", in: await app.transcript() }, 30_000);
    await Bun.sleep(3_000);
    expect(await app.all(soon)).toEqual([]);

    await providers();
    await app.one({ text: /^Signed in until .+\. Its chats stop then\.$/ }, 30_000);
    await app.settle();
    app.picture("sign-in-soon-settings");
    await app.press({ name: "Sign in again" });
    await signInHere(app, "good-code");
    await app.one({ name: "Add another account" }, 60_000);
    await app.gone({ text: /^Signed in until/ });
    app.key("Escape");
  },
  240_000,
);
