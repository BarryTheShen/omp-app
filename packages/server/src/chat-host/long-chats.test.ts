import { afterAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { InternalUrlRouter } from "@oh-my-pi/pi-coding-agent/internal-urls";
import { parseInternalUrl } from "@oh-my-pi/pi-coding-agent/internal-urls/parse";
import type { ProtocolHandler } from "@oh-my-pi/pi-coding-agent/internal-urls/types";
import { boundChatReads } from "./long-chats";

const LONG = "01a18633-f642-75c0-b0bd-ad38cbbf851a";
const SHORT = "01a2842c-1f38-75fd-b899-3a66e1add10e";
/** One that another program runs. */
const OTHER = "02a2842c-1f38-75fd-b899-3a66e1add10e";

/** Whose prompt it is; this address says the same in every one. */
const HOST = {} as Parameters<NonNullable<ProtocolHandler["promptDoc"]>>[0];

const folders: string[] = [];
afterAll(async () => {
  for (const folder of folders) await rm(folder, { recursive: true });
});

/** A chat's file: `turns` times a message and its answer, a minute apart. */
function fileOf(id: string, turns: number): string {
  const began = Date.parse("2026-12-30T08:00:00Z");
  const rows = Array.from({ length: turns }, (_, turn) =>
    [
      { role: "user", content: [{ type: "text", text: `question ${turn + 1}` }] },
      {
        role: "assistant",
        content: [
          { type: "thinking", thinking: "a thought" },
          { type: "text", text: `answer ${turn + 1}` },
        ],
      },
    ].map((message, half) => {
      const at = began + (turn * 2 + half) * 30_000;
      const [own, before] = [turn * 2 + half, turn * 2 + half - 1];
      return {
        type: "message",
        id: `e${own}`,
        parentId: before < 0 ? null : `e${before}`,
        timestamp: new Date(at).toISOString(),
        message: { ...message, timestamp: at },
      };
    }),
  ).flat();
  return [
    { type: "session", version: 3, id, timestamp: "2026-12-30T08:00:00Z", cwd: "/w" },
    ...rows,
  ]
    .map((row) => `${JSON.stringify(row)}\n`)
    .join("");
}

/** omp's address over a folder with a long and a short chat, and one of another program's; `asked`: what omp's own handler was left to answer. */
async function chats() {
  const folder = await mkdtemp(join(tmpdir(), "omp-long-chats-"));
  folders.push(folder);
  await mkdir(join(folder, "-work"));
  await writeFile(
    join(folder, "-work", `2026-12-30T08-00-00-000Z_${LONG}.jsonl`),
    fileOf(LONG, 40),
  );
  await writeFile(
    join(folder, "-work", `2026-12-30T08-00-00-000Z_${SHORT}.jsonl`),
    fileOf(SHORT, 2),
  );
  await writeFile(join(folder, "a file beside the folders"), "");
  const others = await mkdtemp(join(tmpdir(), "omp-long-chats-"));
  folders.push(others);
  await mkdir(join(others, "-work"));
  await writeFile(
    join(others, "-work", `2026-12-30T08-00-00-000Z_${OTHER}.jsonl`),
    fileOf(OTHER, 3),
  );
  const asked: string[] = [];
  let handler = {
    scheme: "session",
    spec: { backing: "virtual", selectors: "lines", immutable: false },
    promptDoc: () => "as omp says it",
    resolve: async (url: URL) => {
      asked.push(url.href);
      return { url: url.href, content: "omp's own", contentType: "text/markdown" };
    },
  } as unknown as ProtocolHandler;
  boundChatReads(
    {
      getHandler: () => handler,
      register: (ours) => {
        handler = ours;
      },
    },
    { folder, others: [folder, others], whole: 4_000, newest: 2_000 },
  );
  const read = async (address: string): Promise<string> =>
    String((await handler.resolve(parseInternalUrl(address))).content);
  return { asked, handler, read, folder };
}

test("of a chat too long to be read whole its newest part is read, which says since when", async () => {
  const { asked, read, folder } = await chats();
  const said = await read(`session://${LONG}?turns=-2,-1`);
  expect(said).toContain("question 39");
  expect(said).toContain("answer 40");
  expect(said).not.toContain("question 38");
  expect(said).not.toContain("a thought");
  const [heading, , note] = said.split("\n");
  expect(heading).toMatch(
    new RegExp(`^# The newest part of chat ${LONG} · turns \\d–\\d of \\d · `),
  );
  expect(note).toMatch(/said since 2026-12-30 08:3\d UTC/);
  expect(note).toContain(join(folder, "-work", `2026-12-30T08-00-00-000Z_${LONG}.jsonl`));
  expect(asked).toEqual([]);
});

test("by the start of its id too, and with what else omp's address takes", async () => {
  const { asked, read } = await chats();
  const all = await read(`session://${LONG.slice(0, 8)}`);
  expect(all).toContain("answer 40");
  expect(all).not.toContain("question 1\n");
  expect(await read(`session://${LONG}?turns=-1&detail=omit,user:full`)).not.toContain("answer 40");
  expect((await read(`session://${LONG}?budget=500`)).length).toBeLessThan(all.length + 500);
  for (const wrong of ["turns=last", "detail=loud", "detail=dog:full", "budget=few"])
    await expect(read(`session://${LONG}?${wrong}`)).rejects.toThrow("session://");
  expect(asked).toEqual([]);
});

test("a chat that another program runs is read as well", async () => {
  const { asked, read } = await chats();
  const said = await read(`session://${OTHER}?turns=-2,-1`);
  expect(said).toContain("turns 2 to 3 of 3");
  expect(said).toContain("answer 3");
  expect(said).not.toContain("question 1");
  expect(asked).toEqual([]);
});

test("a chat of a usual length, one that is not there and the list of chats stay omp's own", async () => {
  const { asked, handler, read } = await chats();
  for (const address of [
    `session://${SHORT}?turns=-1`,
    "session://",
    // Both chats' ids begin so.
    "session://01a",
    "session://ffff",
  ])
    expect(await read(address)).toBe("omp's own");
  expect(asked).toHaveLength(4);
  expect(handler.promptDoc?.(HOST)).toBe("as omp says it");
});

test("omp has the address, and says the same of it to the model", () => {
  const router = new InternalUrlRouter();
  const before = router.getHandler("session")?.promptDoc?.(HOST);
  expect(before).toContain("session://<id>");
  boundChatReads(router);
  expect(router.getHandler("session")?.promptDoc?.(HOST)).toBe(before);
  expect([...router.specs().keys()]).toEqual([...new InternalUrlRouter().specs().keys()]);
});
