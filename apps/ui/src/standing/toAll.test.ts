import { BROADCAST_HOURS, type Broadcast } from "@omp-app/contracts";
import { describe, expect, test } from "vitest";
import {
  backInForm,
  changedToAll,
  countsLine,
  hoursWords,
  newToAll,
  onItsWayToAll,
  readBy,
  sentLine,
  stillOnItsWay,
  toAllLacks,
} from "./toAll";

/** Noon where the reader is, so that the hours around it are the same day's. */
const NOW = new Date(2026, 11, 29, 12, 0).getTime();
const HOUR = 3_600_000;

const sent: Broadcast = {
  id: "b1",
  call: "c1",
  by: { kind: "person" },
  text: "The office is closed on Friday.",
  quotes: [],
  to: { agents: true, chats: true },
  at: NOW - HOUR,
  until: NOW + 47 * HOUR,
  takenBackAt: null,
  agents: [],
  chats: 0,
};

test("how long it counts reads as it is said", () => {
  expect(BROADCAST_HOURS.map(hoursWords)).toEqual([
    "1 hour",
    "1 day",
    "2 days",
    "1 week",
    "No limit",
  ]);
});

test("a message is another one once it is changed, and a refused one comes back before what was typed since", () => {
  const sent = changedToAll(newToAll(), { text: "The office is closed." });
  expect(changedToAll(sent, { hours: 1 }).call).not.toBe(sent.call);
  expect(backInForm(sent, newToAll())).toEqual(sent);
  const both = backInForm(sent, { ...newToAll(), text: "The lift is out." });
  expect(both.text).toBe("The office is closed.\n\nThe lift is out.");
  expect(both.call).not.toBe(sent.call);
});

test("one on its way stands in the list once, whether the list or the answer has it first", () => {
  const first = onItsWayToAll(changedToAll(newToAll(), { text: " The office is closed. " }), NOW);
  const second = onItsWayToAll(changedToAll(newToAll(), { text: "The lift is out." }), NOW);
  expect(first.text).toBe("The office is closed.");
  expect(stillOnItsWay([first, second], [sent])).toEqual([first, second]);
  expect(stillOnItsWay([first, second], [{ ...first, id: "b9" }, sent])).toEqual([second]);
});

test("it goes once it has words and somebody to go to", () => {
  const typed = { ...newToAll(), text: "The office is closed." };
  expect(toAllLacks(typed)).toBeNull();
  expect(toAllLacks({ ...typed, text: " \n" })).toBe("Write what they should know.");
  expect(toAllLacks({ ...typed, text: "x".repeat(4_001) })).toBe("At most 4,000 letters.");
  expect(toAllLacks({ ...typed, to: { agents: false, chats: false } })).toBe(
    "Say whom it goes to.",
  );
});

describe("one that was sent", () => {
  test("says whose it is, to whom, and how long it counts", () => {
    expect(sentLine(sent, NOW)).toBe("You to all agents and chats · 11:00 AM");
    expect(
      sentLine(
        {
          ...sent,
          by: { kind: "agent", agent: "scout", name: "Scout" },
          to: { agents: false, chats: true },
        },
        NOW,
      ),
    ).toBe("Scout to all chats · 11:00 AM");
    expect(countsLine(sent, NOW)).toBe("Counts until Thu 11:00 AM");
    expect(countsLine({ ...sent, until: null }, NOW)).toBe("Counts until you take it back");
    expect(countsLine({ ...sent, until: NOW }, NOW)).toBe("Over since 12:00 PM");
    // Taken back before its time was over.
    expect(countsLine({ ...sent, takenBackAt: NOW - 60_000 }, NOW)).toBe("Taken back 11:59 AM");
  });

  test("names who read it: three agents, and the others by their number", () => {
    const has = (agents: readonly string[], chats: number) =>
      readBy({ agents: [...agents], chats }, (id) => id.toUpperCase());
    expect(has([], 0)).toBe("Nobody has read it yet");
    expect(has([], 1)).toBe("Read by 1 chat");
    expect(has(["a"], 0)).toBe("Read by A");
    expect(has(["a", "b"], 12)).toBe("Read by A, B and 12 chats");
    // "And 1 more" takes the room its name does.
    expect(has(["a", "b", "c", "d"], 0)).toBe("Read by A, B, C and D");
    expect(has(["a", "b", "c", "d", "e"], 2)).toBe("Read by A, B, C, 2 more agents and 2 chats");
  });
});
