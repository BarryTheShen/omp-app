import { describe, expect, test } from "bun:test";
import { isZone, nextAt, nextWake } from "./next-wake";

const at = (iso: string) => Date.parse(iso);
const iso = (time: number) => new Date(time).toISOString().replace(".000Z", "Z");
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];

describe("the next time a wake for a set time comes", () => {
  test("later today, and tomorrow once it has passed, in the person's own zone", () => {
    const nine = { days: EVERY_DAY, at: "09:00", zone: "Asia/Shanghai" };
    expect(iso(nextAt(nine, at("2026-12-25T00:30:00Z")))).toBe("2026-12-25T01:00:00Z");
    expect(iso(nextAt(nine, at("2026-12-25T01:00:00Z")))).toBe("2026-12-26T01:00:00Z");
    // 23:30 there on the 25th is still the 25th; 00:30 is the 26th.
    expect(iso(nextAt(nine, at("2026-12-25T16:30:00Z")))).toBe("2026-12-26T01:00:00Z");
  });

  test("only on its days, by the day where the person is", () => {
    // Monday 08:00 in Shanghai is Monday 00:00 UTC; the 25th of December 2026 is a Friday.
    const monday = { days: [1], at: "08:00", zone: "Asia/Shanghai" };
    expect(iso(nextAt(monday, at("2026-12-25T12:00:00Z")))).toBe("2026-12-28T00:00:00Z");
    expect(iso(nextAt(monday, at("2026-12-28T00:00:00Z")))).toBe("2027-01-04T00:00:00Z");
  });

  test("it keeps the clock's time over a change to summer time and back", () => {
    const nine = { days: EVERY_DAY, at: "09:00", zone: "America/Chicago" };
    // 2027: summer time begins on March 14 and ends on November 7.
    expect(iso(nextAt(nine, at("2027-03-13T20:00:00Z")))).toBe("2027-03-14T14:00:00Z");
    expect(iso(nextAt(nine, at("2027-11-06T20:00:00Z")))).toBe("2027-11-07T15:00:00Z");
  });

  test("an hour the clock skips comes an hour later, and one it shows twice comes once", () => {
    const skipped = { days: EVERY_DAY, at: "02:30", zone: "America/Chicago" };
    expect(iso(nextAt(skipped, at("2027-03-14T07:00:00Z")))).toBe("2027-03-14T08:30:00Z");
    const twice = { days: EVERY_DAY, at: "01:30", zone: "America/Chicago" };
    const first = nextAt(twice, at("2027-11-07T05:00:00Z"));
    expect(iso(first)).toBe("2027-11-07T06:30:00Z");
    expect(iso(nextAt(twice, first))).toBe("2027-11-08T07:30:00Z");
  });

  test("a zone this computer does not know is said", () => {
    expect(isZone("Asia/Shanghai")).toBe(true);
    expect(isZone("Mars/Olympus")).toBe(false);
  });
});

describe("what wakes an agent next", () => {
  const time = (id: string, clock: string, on = true) =>
    ({ id, on, text: "", kind: "time", days: EVERY_DAY, at: clock, zone: "UTC" }) as const;
  const chat = { id: "c", on: true, text: "", kind: "chat" } as const;

  test("the first set time that is on, before anything that only happens", () => {
    const now = at("2026-12-25T10:00:00Z");
    expect(nextWake([chat, time("a", "09:00"), time("b", "12:00")], now)).toEqual({
      kind: "time",
      at: at("2026-12-25T12:00:00Z"),
    });
    expect(nextWake([time("b", "12:00", false), chat], now)).toEqual({ kind: "chat", at: null });
    expect(nextWake([{ ...chat, on: false }], now)).toBeNull();
  });
});
