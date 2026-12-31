/**
 * A chat reads another one that omp itself does not do right by (`chat-host/long-chats.ts`), end to end on the fake model
 * provider: `read` gets it by the address a chat named in a message goes by. Of a file too long to be read whole, here a
 * hole but for its first and its last lines, it gets the newest part. Runs from source and compiled
 * (`sdk-chat-host-harness.ts`).
 */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, open, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { CHATS_VARIABLE } from "../../src/chat-program/said-in";
import { chatHostChats, lastReply, PROGRAMS, realTest, resultOf } from "./sdk-chat-host-harness";

const chats = chatHostChats();
afterEach(() => chats.stopAll(), 60_000);

const ID = "01b00000-0000-7000-8000-000000000001";
const HOLE_BYTES = 401 * 1024 * 1024;

const said = (id: string, parentId: string | null, role: string, text: string) => ({
  type: "message",
  id,
  parentId,
  timestamp: "2026-12-30T08:00:00.000Z",
  message: {
    role,
    content: [{ type: "text", text }],
    timestamp: Date.parse("2026-12-30T08:00:00Z"),
  },
});

async function longChat(agentDir: string, folder: string): Promise<void> {
  const chat = join(agentDir, "sessions", "-another-folder");
  await mkdir(chat, { recursive: true });
  const file = await open(join(chat, `2026-12-01T08-00-00-000Z_${ID}.jsonl`), "w");
  const lines = (rows: readonly object[]) => rows.map((row) => `${JSON.stringify(row)}\n`).join("");
  await file.write(
    lines([
      { type: "session", version: 3, id: ID, timestamp: "2026-12-01T08:00:00.000Z", cwd: folder },
      said("m0", null, "user", "the first question"),
    ]),
    0,
  );
  await file.write(
    `\n${lines([
      said("m1", "m0", "user", "an older question"),
      said("m2", "m1", "assistant", "an older answer"),
      said("m3", "m2", "user", "the last question"),
      said("m4", "m3", "assistant", "the last answer"),
    ])}`,
    HOLE_BYTES,
  );
  await file.close();
}

describe("another chat by its address", () => {
  for (const program of PROGRAMS) {
    const programTest = program.command === undefined ? test.skip : realTest;

    programTest(
      `${program.name}: of one too long to be read whole omp's read gets the last turn, and where the rest is found`,
      async () => {
        const folders = await chats.prepare();
        await longChat(folders.agentDir, folders.folder);
        const chat = await chats.start(program.command ?? [], { folders });
        await chat.client.hello;
        await chat.client.request("prompt", {
          text: `call_tool read {"path":"session://${ID}?turns=-1"}`,
        });
        await chat.next(resultOf("1"));
        const read = lastReply(chat);
        expect(read).toContain("The newest part of chat");
        expect(read).toContain("the last answer");
        expect(read).not.toContain("an older answer");
        expect(read).toContain(`2026-12-01T08-00-00-000Z_${ID}.jsonl`);
      },
      60_000,
    );

    programTest(
      `${program.name}: omp's read gets one that another program runs`,
      async () => {
        const folders = await chats.prepare();
        const others = join(folders.home, "chats", "another", "sessions");
        await mkdir(join(others, "-work"), { recursive: true });
        await writeFile(
          join(others, "-work", `2026-12-01T08-00-00-000Z_${ID}.jsonl`),
          [
            {
              type: "session",
              version: 3,
              id: ID,
              timestamp: "2026-12-01T08:00:00.000Z",
              cwd: "/w",
            },
            said("m1", null, "user", "an older question"),
            said("m2", "m1", "assistant", "an older answer"),
            said("m3", "m2", "user", "the last question"),
            said("m4", "m3", "assistant", "the last answer"),
          ]
            .map((row) => `${JSON.stringify(row)}\n`)
            .join(""),
        );
        const chat = await chats.start(program.command ?? [], {
          folders,
          env: { [CHATS_VARIABLE]: JSON.stringify([others]) },
        });
        await chat.client.hello;
        await chat.client.request("prompt", {
          text: `call_tool read {"path":"session://${ID}?turns=-1"}`,
        });
        await chat.next(resultOf("1"));
        const read = lastReply(chat);
        expect(read).toContain(`Chat ${ID}, turn 2 of 2`);
        expect(read).toContain("the last answer");
        expect(read).not.toContain("an older answer");
      },
      60_000,
    );
  }
});
