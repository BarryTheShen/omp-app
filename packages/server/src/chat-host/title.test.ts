import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CHAT_NAME_PROMPT } from "../chat-program/chat-name";
import { chatNamePrompt, LastingName, STAYS_AFTER_MS } from "./title";

const BEGUN = Date.UTC(2026, 11, 1);
/** A model whose side turns read the chat from its cache, as the chats' own do. */
const model = { provider: "anthropic", id: "claude-opus-5-6", api: "anthropic-messages" };

function chat(
  reply: string,
  over: { source?: "auto" | "user"; name?: string; model?: unknown } = {},
) {
  const asked: string[] = [];
  const named: [string, string | undefined][] = [];
  const state = { source: over.source ?? "auto", reply };
  const session = {
    model: "model" in over ? over.model : model,
    sessionId: "one",
    sessionName: over.name ?? "Retry queue",
    sessionManager: {
      getHeader: () => ({ timestamp: new Date(BEGUN).toISOString() }),
      get titleSource() {
        return state.source;
      },
    },
    runEphemeralTurn: async ({ promptText }: { promptText: string }) => {
      asked.push(promptText);
      return { replyText: state.reply };
    },
    setSessionName: async (name: string, source?: "auto" | "user") => {
      named.push([name, source]);
      state.source = source ?? "auto";
      return true;
    },
  };
  return { session: session as never, asked, named, state };
}

let noTitle: string | undefined;
beforeEach(() => {
  noTitle = process.env.PI_NO_TITLE;
  delete process.env.PI_NO_TITLE;
});
afterEach(() => {
  if (noTitle !== undefined) process.env.PI_NO_TITLE = noTitle;
});

test("a chat that goes on another day gets the name it keeps, once", async () => {
  const { session, asked, named } = chat("<title>Message queue</title>");
  let now = BEGUN + STAYS_AFTER_MS - 1;
  const lasting = new LastingName(session, () => now);
  await lasting.settled();
  expect(asked).toEqual([]);
  now += 1;
  await lasting.settled();
  expect(asked).toHaveLength(1);
  expect(asked[0]).toContain("since 2026-12-01");
  expect(asked[0]).toContain('"Retry queue"');
  // As the person's: neither omp nor this gives it another one.
  expect(named).toEqual([["Message queue", "user"]]);
  await lasting.settled();
  await new LastingName(session, () => now).settled();
  expect(asked).toHaveLength(1);
});

test("a name of the person's stays, also one given while it asks", async () => {
  const theirs = chat("<title>Message queue</title>", { source: "user" });
  await new LastingName(theirs.session, () => BEGUN + STAYS_AFTER_MS).settled();
  expect(theirs.asked).toEqual([]);
  const meanwhile = chat("<title>Message queue</title>");
  const waits = new LastingName(meanwhile.session, () => BEGUN + STAYS_AFTER_MS).settled();
  meanwhile.state.source = "user";
  await waits;
  expect(meanwhile.asked).toHaveLength(1);
  expect(meanwhile.named).toEqual([]);
});

test("a reply without a name changes nothing, and it is not asked again and again", async () => {
  for (const reply of ["", "I'd call it Message queue", "<title>none</title>", "<title/>"]) {
    const { session, asked, named } = chat(reply);
    const lasting = new LastingName(session, () => BEGUN + STAYS_AFTER_MS);
    await lasting.settled();
    await lasting.settled();
    expect(asked).toHaveLength(1);
    expect(named).toEqual([]);
  }
});

test("nothing is asked where it would cost the whole chat, for a chat without a name, or with names switched off", async () => {
  const late = () => BEGUN + STAYS_AFTER_MS;
  const none = chat("<title>Message queue</title>", { model: undefined });
  await new LastingName(none.session, late).settled();
  const unnamed = chat("<title>Message queue</title>", { name: "" });
  await new LastingName(unnamed.session, late).settled();
  process.env.PI_NO_TITLE = "1";
  const off = chat("<title>Message queue</title>");
  await new LastingName(off.session, late).settled();
  delete process.env.PI_NO_TITLE;
  expect([...none.asked, ...unnamed.asked, ...off.asked]).toEqual([]);
});

test("a TITLE_SYSTEM.md of the person's own goes before the app's words", async () => {
  const folder = mkdtempSync(join(tmpdir(), "omp-app-title-"));
  try {
    expect(await chatNamePrompt(folder)).toBe(CHAT_NAME_PROMPT);
    mkdirSync(join(folder, ".omp"));
    writeFileSync(join(folder, ".omp", "TITLE_SYSTEM.md"), "Name it\nin one word.\n");
    expect(await chatNamePrompt(folder)).toContain("in one word.");
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
