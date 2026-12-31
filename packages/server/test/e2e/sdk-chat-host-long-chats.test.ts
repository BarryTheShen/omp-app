/**
 * A chat reads another one whose file is too long to be read whole (`chat-host/long-chats.ts`), end to end on the fake
 * model provider: omp's `read` gets the newest part of it, by the address a chat named in a message goes by. The file is
 * a hole but for its first and its last lines. Runs from source and compiled (`sdk-chat-host-harness.ts`).
 */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, open } from "node:fs/promises";
import { join } from "node:path";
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

describe("another chat too long to be read whole", () => {
  for (const program of PROGRAMS) {
    const programTest = program.command === undefined ? test.skip : realTest;

    programTest(
      `${program.name}: omp's read gets its last turn, and where the rest is found`,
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
  }
});
