import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { Pressed, pressedSet } from "./pressed";

/** A request the test answers itself. */
function request(): {
  send: () => Promise<string>;
  sent: () => boolean;
  answer: () => void;
  refuse: () => void;
} {
  let sent = false;
  let answer = (): void => undefined;
  let refuse = (): void => undefined;
  const wait = new Promise<string>((resolve, reject) => {
    answer = () => resolve("done");
    refuse = () => reject(new Error("no"));
  });
  return {
    send: () => {
      sent = true;
      return wait;
    },
    sent: () => sent,
    answer: () => answer(),
    refuse: () => refuse(),
  };
}

describe("what was pressed shows until the server has it", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  test("at the press, and a moment past the answer: the server's own news of it may still be on its way", async () => {
    const pins = new Pressed<string, boolean>();
    const seen = vi.fn();
    pins.subscribe(seen);
    const one = request();
    const done = pins.press("a", false, one.send);
    expect([...pressedSet(new Set(["a", "b"]), pins.getSnapshot())]).toEqual(["b"]);
    expect(seen).toHaveBeenCalledTimes(1);
    one.answer();
    await expect(done).resolves.toBe("done");
    expect(pins.getSnapshot()).toHaveLength(1);
    vi.runAllTimers();
    expect(pins.getSnapshot()).toHaveLength(0);
  });

  test("the other half of a double click is told from a press of its own", () => {
    const pins = new Pressed<string, boolean>();
    expect(pins.double()).toBe(false);
    void pins.press("a", true, request().send);
    vi.advanceTimersByTime(200);
    expect(pins.double()).toBe(true);
    vi.advanceTimersByTime(200);
    expect(pins.double()).toBe(false);
  });

  test("a refused press is taken back at once, and who pressed hears why", async () => {
    const pins = new Pressed<string, boolean>();
    const one = request();
    const done = pins.press("a", true, one.send);
    one.refuse();
    await expect(done).rejects.toThrow("no");
    expect(pins.getSnapshot()).toHaveLength(0);
  });

  test("in one lane each press goes out once the one before is answered, also a refused one; the last on a thing shows", async () => {
    const pins = new Pressed<string, boolean>({ oneLane: true });
    const [first, second, third] = [request(), request(), request()];
    const refused = pins.press("a", true, first.send).catch(() => "refused");
    const b = pins.press("b", true, second.send);
    const back = pins.press("b", false, third.send);
    await vi.advanceTimersByTimeAsync(0);
    expect([first.sent(), second.sent(), third.sent()]).toEqual([true, false, false]);
    expect([...pressedSet(new Set(), pins.getSnapshot())]).toEqual(["a"]);
    first.refuse();
    await expect(refused).resolves.toBe("refused");
    await vi.advanceTimersByTimeAsync(0);
    expect([second.sent(), third.sent()]).toEqual([true, false]);
    second.answer();
    await b;
    await vi.advanceTimersByTimeAsync(0);
    expect(third.sent()).toBe(true);
    third.answer();
    await back;
  });

  test("two things in lanes of their own do not wait for each other", async () => {
    const edits = new Pressed<string, string>();
    const [one, other] = [request(), request()];
    void edits.press("a", "x", one.send);
    void edits.press("b", "y", other.send);
    await vi.advanceTimersByTimeAsync(0);
    expect([one.sent(), other.sent()]).toEqual([true, true]);
  });
});
