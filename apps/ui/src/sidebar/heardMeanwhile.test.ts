import type { ThreadId } from "@omp-app/contracts";
import { describe, expect, test } from "vitest";
import { heardMeanwhile } from "./heardMeanwhile";

const chat = "chat-1" as ThreadId;
const other = "chat-2" as ThreadId;

describe("heardMeanwhile", () => {
  test("news that came since the list was asked for stands over the answer", () => {
    const heard = heardMeanwhile();
    const read = heard.asks();
    heard.hears(chat, false);
    heard.hears(other, true);
    expect([...read.now([chat])]).toEqual([other]);
  });

  test("an answer asked for after the news stands over it", () => {
    const heard = heardMeanwhile();
    heard.hears(chat, false);
    const read = heard.asks();
    expect(read.hasHeard(chat)).toBe(false);
    expect([...read.now([chat])]).toEqual([chat]);
  });
});
