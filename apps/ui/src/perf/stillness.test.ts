import { ClientTraceReport } from "@omp-app/contracts";
import { describe, expect, test } from "vitest";
import { type SeenRow, wentDown } from "./stillness";

const row = (key: string, kind: string, top: number, height: number): SeenRow => ({
  key,
  kind,
  top,
  height,
});

describe("the text at a chat's end", () => {
  test("goes down when a card shuts again, and says which one did", () => {
    const down = wentDown(
      [row("reply", "entry", 100, 300), row("call", "entry", 400, 250)],
      [
        row("reply", "entry", 201, 300),
        row("call", "entry", 501, 109),
        row("live", "working", 610, 40),
      ],
    );
    expect(down).toEqual({ px: 101, changed: ["entry-250-109", "came-working-40"] });
    // The words are ones the server's log takes.
    expect(ClientTraceReport.shape.supported.parse(down?.changed)).toEqual(down?.changed);
  });

  test("goes up as rows come in, and trembles by a pixel or two, which is no going down", () => {
    const before = [row("reply", "entry", 100, 300), row("thinking", "stream", 400, 42)];
    expect(wentDown(before, [row("reply", "entry", 52, 300)])).toBeNull();
    expect(wentDown(before, [row("reply", "entry", 102, 300)])).toBeNull();
  });

  test("stays where it is when a long reply comes in over the line that omp works", () => {
    const before = [row("sent", "entry", 66, 74), row("live:working", "working", 140, 38)];
    const now = [row("reply", "entry", -1_200, 1_900), row("live:working", "working", 700, 38)];
    expect(wentDown(before, now)).toBeNull();
  });

  test("goes by the topmost row still there; with none there is nothing to go by", () => {
    const before = [row("older", "entry", -400, 500), row("stream", "stream", 100, 42)];
    expect(wentDown(before, [row("stream", "stream", 160, 42)])).toEqual({
      px: 60,
      changed: ["went-entry-500"],
    });
    expect(wentDown(before, [row("another", "entry", 700, 42)])).toBeNull();
  });
});
