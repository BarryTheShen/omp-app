import { describe, expect, test } from "vitest";
import { afterSend, sinceText, threadFromMessage } from "./threads";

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
