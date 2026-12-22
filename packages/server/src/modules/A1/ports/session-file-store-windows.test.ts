import { describe, expect, test } from "bun:test";
import type { SessionEntryWindow, SessionEntryWindowArgs } from "@omp-app/contracts";
import type { A1PortContext } from "./context";
import { createSessionFileStoreRegistration } from "./session-file-store";

/** A store whose chats each hold one entry of `bytes`; a file named `gone` cannot be read. */
function port(bytes: number) {
  const read: string[] = [];
  const context = {
    sessionFileStore: {
      onBackground: () => () => undefined,
      readEntryWindow: async (args: SessionEntryWindowArgs): Promise<SessionEntryWindow> => {
        read.push(args.sessionFile);
        if (args.sessionFile.includes("gone")) throw new Error("no such file");
        return {
          sessionFile: args.sessionFile,
          leafId: null,
          fileLastId: null,
          entries: [{ id: args.sessionFile, text: "x".repeat(bytes) }],
          oldestId: null,
          hasOlder: false,
        };
      },
    },
    publish: () => undefined,
    watchStreamActivity: () => () => undefined,
  } as unknown as A1PortContext;
  const handler = createSessionFileStoreRegistration(context).handlers.readEntryWindows;
  if (handler === undefined) throw new Error("the port has no readEntryWindows handler");
  const ask = async (files: readonly string[], maxBytes?: number) => {
    const answer = (await handler(
      { windows: files.map((sessionFile) => ({ sessionFile })), maxBytes },
      {
        signal: new AbortController().signal,
      } as never,
    )) as { windows: (SessionEntryWindow | null)[] };
    return answer.windows.map((window) => window?.sessionFile ?? null);
  };
  return { ask, read };
}

describe("several chats' windows in one read", () => {
  test("each in its place; one whose file cannot be read is left out, not the others", async () => {
    const { ask } = port(10);
    expect(await ask(["/s/a.jsonl", "/s/gone.jsonl", "/s/b.jsonl"])).toEqual([
      "/s/a.jsonl",
      null,
      "/s/b.jsonl",
    ] as never);
  });

  test("once the answer is as large as asked, the rest is left for the next read, and not read for nothing", async () => {
    const { ask, read } = port(700);
    expect(await ask(["/s/a.jsonl", "/s/b.jsonl", "/s/c.jsonl"], 1_024)).toEqual([
      "/s/a.jsonl",
      "/s/b.jsonl",
      null,
    ] as never);
    expect(read).toEqual(["/s/a.jsonl", "/s/b.jsonl"]);
  });
});
