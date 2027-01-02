import type { AppClient } from "@omp-app/client";
import { afterEach, expect, test, vi } from "vitest";
import { KeptLogs } from "./keptLogs";

const MINUTE = 60_000;
afterEach(() => void vi.useRealTimers());

/** A server with logs; each read waits until `answer` lets it go. */
function server() {
  const asked: string[] = [];
  const waiting: (() => void)[] = [];
  const client = {
    hasCapability: () => true,
    port: () => ({
      readSubagent: ({ sessionFile }: { sessionFile: string }) =>
        new Promise((resolve) => {
          asked.push(sessionFile);
          waiting.push(() => resolve({ entries: [{ of: sessionFile }], fromByte: 0, nextByte: 9 }));
        }),
    }),
  } as unknown as AppClient;
  const answer = async (): Promise<void> => {
    while (waiting.length > 0) {
      for (const each of waiting.splice(0)) each();
      await vi.advanceTimersByTimeAsync(0);
    }
  };
  return { asked, answer, logs: new KeptLogs(client) };
}
const files = (many: number): string[] => Array.from({ length: many }, (_, at) => `/s/${at}.jsonl`);

test("logs are read ahead three at once, each once, and are there until they are old", async () => {
  vi.useFakeTimers();
  const { asked, answer, logs } = server();
  logs.ahead(files(5));
  expect(asked).toEqual(files(3));
  await answer();
  expect(asked).toEqual(files(5));
  logs.ahead(files(5));
  expect(asked).toHaveLength(5);
  expect(logs.get("/s/4.jsonl")).toMatchObject({ start: 0, nextByte: 9 });
  vi.advanceTimersByTime(6 * MINUTE);
  expect(logs.get("/s/4.jsonl")).toBeNull();
});

test("one opened while it is read ahead waits for that read, and the logs used last are the ones kept", async () => {
  vi.useFakeTimers();
  const { asked, answer, logs } = server();
  logs.ahead(files(1));
  const opened = logs.newest("/s/0.jsonl");
  expect(asked).toHaveLength(1);
  await answer();
  expect((await opened).nextByte).toBe(9);
  logs.ahead(files(20));
  await answer();
  expect(files(20).filter((file) => logs.get(file) !== null)).toEqual(files(20).slice(4));
});
