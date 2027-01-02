import { ThreadId, type WakeUp } from "@omp-app/contracts";
import { describe, expect, it } from "vitest";
import { shownWakeUps } from "./useWakeUps";
import { byChat, wakeUpLine, wakeUpOf, wakeUpTime, wakeUpTurned, wakeUpTyped } from "./words";

const chat = ThreadId.parse("chat-1");
const other = ThreadId.parse("chat-2");
const NOW = new Date(2026, 11, 31, 8, 0).getTime();
const HOUR = 3_600_000;

const wakeUp = (part: Partial<WakeUp> = {}): WakeUp => ({
  id: "pull1",
  chat,
  title: "Internships",
  days: [0, 1, 2, 3, 4, 5, 6],
  at: "09:00",
  zone: "Asia/Shanghai",
  text: "Pull the job boards.",
  on: true,
  by: "user",
  next: NOW + HOUR,
  last: null,
  waits: false,
  problem: null,
  ...part,
});

describe("a wake-up's words", () => {
  it("names its days and time, and the place whose clock it goes by when it is not the reader's", () => {
    expect(wakeUpTime(wakeUp(), "Asia/Shanghai")).toBe("Every day at 9:00 AM");
    expect(wakeUpTime(wakeUp({ days: [6, 0] }), "America/Chicago")).toBe(
      "Weekends at 9:00 AM, Shanghai time",
    );
  });

  it("says when it rings next and rang last, or what keeps it", () => {
    expect(wakeUpLine(wakeUp({ last: NOW - 23 * HOUR }), NOW)).toBe(
      "Next: 9:00 AM · Last: yesterday 9:00 AM",
    );
    expect(wakeUpLine(wakeUp({ waits: true, by: "chat" }), NOW)).toBe(
      "Waiting until the chat is idle · Set by the chat",
    );
    expect(wakeUpLine(wakeUp({ on: false, next: null }), NOW)).toBe("Off");
    expect(wakeUpLine(wakeUp({ next: null }), NOW)).toBe("On");
  });
});

describe("its form", () => {
  it("says what is missing, and keeps one id however often it is saved", () => {
    const typed = wakeUpTyped();
    expect(wakeUpOf(typed, chat)).toBe("Enter the instructions.");
    expect(wakeUpOf({ ...typed, text: "Look.", days: [] }, chat)).toBe("Select at least one day.");
    const asked = wakeUpOf({ ...typed, text: " Look. " }, chat);
    expect(asked).toEqual({ ...typed, chat, text: "Look.", on: true });
    expect(wakeUpOf({ ...typed, text: "Look." }, chat)).toEqual(asked);
  });

  it("keeps the zone of one that is changed", () => {
    expect(wakeUpTyped(wakeUp({ zone: "America/Chicago" })).zone).toBe("America/Chicago");
  });
});

describe("the list as it is pressed", () => {
  it("shows a new one, a changed one and one taken away before the server has them", () => {
    const told = [wakeUp(), wakeUp({ id: "second2", chat: other, by: "chat" })];
    const off = wakeUpTurned(told[1] as WakeUp, false);
    const shown = shownWakeUps(told, [
      { on: "pull1", as: null },
      { on: "second2", as: off },
      { on: "new3", as: { ...off, id: "new3", text: "Mine.", on: true } },
    ]);
    expect(shown).toMatchObject([
      { id: "second2", on: false, title: "Internships", by: "chat", next: null },
      { id: "new3", on: true, title: null, by: "user" },
    ]);
  });
});

it("puts them under their chats, in the order the chats got their first", () => {
  const list = [
    wakeUp(),
    wakeUp({ id: "b", chat: other, title: null }),
    wakeUp({ id: "c", at: "18:00" }),
  ];
  expect(byChat(list).map(({ title, its }) => [title, its.map(({ id }) => id)])).toEqual([
    ["Internships", ["pull1", "c"]],
    ["New chat", ["b"]],
  ]);
});
