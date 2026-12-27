import type { AppClient } from "@omp-app/client";
import type { FolderPath, SessionFile, SessionListResult } from "@omp-app/contracts";
import { describe, expect, test } from "vitest";
import { OlderReader } from "./olderChats";

const FOLDER = "/w" as FolderPath;
/** A chat last used on this day of a month. */
const chat = (id: string, day: number): SessionFile =>
  ({
    id,
    title: id,
    updatedAt: `2026-10-${String(day).padStart(2, "0")}T10:00:00.000Z`,
  }) as unknown as SessionFile;
const page = (sessions: readonly SessionFile[], next: string | null): SessionListResult =>
  ({ sessions, nextCursor: next }) as unknown as SessionListResult;

/** A reader over a server that answers each page when told to: `answer` settles the oldest question. */
function reader() {
  const asked: { cursor?: string }[] = [];
  const waiting: ((answer: SessionListResult | Error) => void)[] = [];
  const said: { ids: string[]; reading: boolean }[] = [];
  const client = {
    hasCapability: () => true,
    harnesses: [],
    port: () => ({
      listSessions: (args: { cursor?: string }) =>
        new Promise<SessionListResult>((resolve, reject) => {
          asked.push(args);
          waiting.push((answer) => (answer instanceof Error ? reject(answer) : resolve(answer)));
        }),
    }),
  } as unknown as AppClient;
  const older = new OlderReader(client, FOLDER, (now) =>
    said.push({ ids: now.older.map((session) => session.id), reading: now.readingOlder }),
  );
  const answer = async (with_: SessionListResult | Error) => {
    waiting.shift()?.(with_);
    await new Promise((next) => setTimeout(next, 0));
  };
  return { older, answer, asked, now: () => said.at(-1) };
}

describe("a search's older chats", () => {
  test("are read page by page from where the list's first page ended", async () => {
    const { older, answer, asked, now } = reader();
    older.firstPage(page([chat("new", 20)], "after-new"));
    older.read();
    expect(now()).toEqual({ ids: [], reading: true });
    await answer(page([chat("b", 9)], "after-b"));
    expect(now()).toEqual({ ids: ["b"], reading: true });
    await answer(page([chat("a", 8)], null));
    expect(now()).toEqual({ ids: ["b", "a"], reading: false });
    expect(asked.map((args) => args.cursor)).toEqual(["after-new", "after-b"]);
  });

  test("hold a chat that newer ones pushed over the first page's end meanwhile", async () => {
    const { older, answer, now } = reader();
    older.firstPage(page([chat("c", 12), chat("wanted", 11)], "after-wanted"));
    older.read();
    // An older chat was used: it heads the list, and the chat looked for is neither on the page nor in what is read.
    older.firstPage(page([chat("a", 20), chat("c", 12)], "after-c"));
    expect(now()?.ids).toEqual(["wanted"]);
    await answer(page([chat("b", 9), chat("a", 8)], null));
    expect(now()).toEqual({ ids: ["b", "a", "wanted"], reading: false });
  });

  test("a chat deleted from the first page is not taken for an older one", () => {
    const { older, now } = reader();
    older.firstPage(page([chat("c", 12), chat("deleted", 11)], "after-deleted"));
    older.firstPage(page([chat("c", 12), chat("b", 9)], "after-b"));
    expect(now()).toBeUndefined();
    // Nor the last of a list that is all on its first page.
    older.firstPage(page([chat("c", 12)], null));
    expect(now()).toBeUndefined();
  });

  test("a search before the first page is there is answered once it is", async () => {
    const { older, answer, asked, now } = reader();
    older.read();
    expect(now()?.reading).toBe(true);
    expect(asked).toHaveLength(0);
    older.firstPage(page([chat("new", 20)], "after-new"));
    await answer(page([chat("a", 8)], null));
    expect(now()).toEqual({ ids: ["a"], reading: false });
    // With no older chats there is nothing to wait for.
    const all = reader();
    all.older.read();
    all.older.firstPage(page([chat("new", 20)], null));
    expect(all.now()).toEqual({ ids: [], reading: false });
  });

  test("those of the last search stay while they are read again, also when the line drops", async () => {
    const { older, answer, now } = reader();
    older.firstPage(page([chat("new", 20)], "after-new"));
    older.read();
    await answer(page([chat("b", 9), chat("a", 8)], null));
    older.read();
    expect(now()).toEqual({ ids: ["b", "a"], reading: true });
    await answer(new Error("closed"));
    expect(now()).toEqual({ ids: ["b", "a"], reading: false });
    // One deleted meanwhile goes with the end of the next read.
    older.read();
    await answer(page([chat("a", 8)], null));
    expect(now()).toEqual({ ids: ["a"], reading: false });
  });

  test("one deleted here is out at once, and a read begun before does not bring it back", async () => {
    const { older, answer, now } = reader();
    older.firstPage(page([chat("new", 20)], "after-new"));
    older.read();
    await answer(page([chat("b", 9), chat("a", 8)], null));
    older.read();
    older.drop("b" as SessionFile["id"]);
    expect(now()).toEqual({ ids: ["a"], reading: true });
    await answer(page([chat("b", 9), chat("a", 8)], null));
    expect(now()).toEqual({ ids: ["a"], reading: false });
  });
});
