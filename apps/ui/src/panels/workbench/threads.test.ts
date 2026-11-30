import type { AppClient } from "@omp-app/client";
import { describe, expect, test } from "vitest";
import { afterSend, sharedListOf, sinceText, threadFromMessage } from "./threads";

describe("a page's Workbench list", () => {
  /** A connection whose list answers when told to, and whose `changed` the test fires. */
  function connection() {
    const answers: ((list: unknown) => void)[] = [];
    let changed: (payload: unknown) => void = () => undefined;
    const client = {
      port: () => ({ list: () => new Promise((resolve) => answers.push(resolve)) }),
      subscribe: () =>
        Promise.resolve({
          onEvent: (listener: (payload: unknown) => void) => {
            changed = listener;
            return () => undefined;
          },
          unsubscribe: () => Promise.resolve(),
        }),
      onOutage: () => () => undefined,
    } as unknown as AppClient;
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
    return { client, answers, fire: () => changed({ id: null }), settle };
  }

  test("every part of the page shares one read, and changes during a read bring one more read, not one each", async () => {
    const { client, answers, fire, settle } = connection();
    const shared = sharedListOf(client);
    const stops = Array.from({ length: 6 }, () => shared.subscribe(() => undefined));
    await settle();
    expect(answers).toHaveLength(1);
    // An answer posts several entries: five changes while the first read is out.
    for (let n = 0; n < 5; n++) fire();
    expect(answers).toHaveLength(1);
    answers[0]?.({ threads: [] });
    await settle();
    expect(answers).toHaveLength(2);
    answers[1]?.({ threads: [] });
    await settle();
    expect(answers).toHaveLength(2);
    expect(shared.getSnapshot().list).toEqual({ threads: [] });
    for (const stop of stops) stop();
  });
});

describe("a thread from the Workbench's message box", () => {
  test("a short one-line message is the title, with no text of its own", () => {
    expect(threadFromMessage("  When is the job app done?  ")).toEqual({
      title: "When is the job app done?",
      text: "",
    });
  });

  test("more lines: the first is the title, and the whole message is the text", () => {
    expect(threadFromMessage("Slow new chat\n\nIt takes 30 s to list.")).toEqual({
      title: "Slow new chat",
      text: "Slow new chat\n\nIt takes 30 s to list.",
    });
  });

  test("a long first line is cut at a word for the title, and kept whole in the text", () => {
    const long =
      "So when is everything done for the job app that I asked about yesterday, and what still waits on me";
    const thread = threadFromMessage(long);
    expect(thread?.title).toBe(
      "So when is everything done for the job app that I asked about yesterday, and…",
    );
    expect(thread?.title.length).toBeLessThanOrEqual(80);
    expect(thread?.text).toBe(long);
  });

  test("nothing but spaces opens nothing", () => {
    expect(threadFromMessage(" \n  ")).toBeNull();
  });
});

describe("a Workbench box after its send comes back", () => {
  test("what was sent leaves; what was typed after it while it went stays", () => {
    expect(afterSend("Any news?", "Any news?")).toBe("");
    expect(afterSend("Any news?\nAnd the tests", "Any news?")).toBe("And the tests");
  });
  test("a box changed in the sent words themselves keeps everything", () => {
    expect(afterSend("Any news at all?", "Any news?")).toBe("Any news at all?");
  });
});

describe("how long ago a thread moved", () => {
  const now = Date.UTC(2026, 10, 30, 12, 0);
  test("minutes, hours and days, then the day itself", () => {
    expect(sinceText(now - 20_000, now)).toBe("now");
    expect(sinceText(now - 5 * 60_000, now)).toBe("5m");
    expect(sinceText(now - 3 * 3_600_000, now)).toBe("3h");
    expect(sinceText(now - 2 * 86_400_000, now)).toBe("2d");
    expect(sinceText(now - 30 * 86_400_000, now)).toBe("Oct 31");
  });
});
