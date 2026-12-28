// The desktop app says of a message to all what the web does (`apps/ui/src/standing/toAll.ts`): its own copies in
// `qml/toall.mjs`, held to the web's functions over the same messages.
import { expect, test } from "bun:test";
import * as contracts from "../../../packages/contracts/src/index";
import * as web from "../../ui/src/standing/toAll";
import * as qt from "../qml/toall.mjs";

const NOW = new Date(2026, 11, 26, 14, 30).getTime();
const HOUR = 3_600_000;

const one = (fields: Partial<contracts.Broadcast> = {}): contracts.Broadcast => ({
  id: contracts.BroadcastId.parse("b1"),
  call: "c1",
  by: { kind: "person" },
  text: "The build server is away until noon.",
  quotes: [],
  to: { agents: true, chats: true },
  at: NOW - HOUR,
  until: NOW + 47 * HOUR,
  takenBackAt: null,
  agents: [],
  chats: 0,
  ...fields,
});
/** A form without its own id, which is another at each change. */
const but = ({ call, ...typed }: web.ToAllTyped): Omit<web.ToAllTyped, "call"> => typed;

test("the words, the limits and the choices are the web's", () => {
  expect(qt.TO_ALL).toEqual(web.TO_ALL);
  expect(qt.TEXT_MAX).toBe(contracts.BROADCAST_TEXT_MAX);
  expect(qt.HOURS).toEqual([...contracts.BROADCAST_HOURS]);
  for (const hours of [...contracts.BROADCAST_HOURS, 2, 72, 336])
    expect(qt.hoursWords(hours)).toBe(web.hoursWords(hours));
});

test("the form is the web's, and each change makes it another message", () => {
  const [mine, theirs] = [qt.newToAll(), web.newToAll()];
  expect(but(mine)).toEqual(but(theirs));
  // The server takes an id of this form.
  const port = contracts.BroadcastsPort.methods.send.args;
  expect(port.shape.call.safeParse(mine.call).success).toBe(true);
  const change = { text: "Hello", to: { agents: false, chats: true } };
  expect(but(qt.changedToAll(mine, change))).toEqual(but(web.changedToAll(theirs, change)));
  expect(qt.changedToAll(mine, change).call).not.toBe(mine.call);
  // Refused, with nothing typed since it is the same message; else its words stand before the new ones.
  expect(qt.backInForm(mine, { ...mine, text: "  " })).toBe(mine);
  const refused = { ...theirs, text: "First" };
  const since = { ...theirs, text: "Second" };
  expect(but(qt.backInForm(refused, since))).toEqual(but(web.backInForm(refused, since)));
});

test("what a message lacks", () => {
  for (const text of ["", "  \n", "Hello", "x".repeat(4_000), "x".repeat(4_001)])
    for (const to of [
      { agents: true, chats: false },
      { agents: false, chats: false },
    ]) {
      const typed = { ...web.newToAll(), text, to };
      expect(qt.toAllLacks(typed)).toBe(web.toAllLacks(typed));
    }
});

test("one on its way stands in the list until the server has it", () => {
  for (const hours of contracts.BROADCAST_HOURS) {
    const typed = { ...web.newToAll(), text: " Hello ", hours };
    expect(qt.onItsWayToAll(typed, NOW)).toEqual(web.onItsWayToAll(typed, NOW));
  }
  const sending = [one({ id: contracts.BroadcastId.parse("c2"), call: "c2", at: NOW })];
  const older = one();
  expect(qt.listed(null, [], {})).toBeNull();
  expect(qt.listed([older], sending, {})).toEqual([{ ...sending[0], onItsWay: true }, older]);
  const there = one({ id: contracts.BroadcastId.parse("b2"), call: "c2", at: NOW + 5 });
  expect(web.stillOnItsWay(sending, [older, there])).toEqual([]);
  expect(qt.listed([older, there], sending, {})).toEqual([there, older]);
  // Taken back from the press on; the server's own time once it said it.
  expect(qt.listed([older], [], { b1: NOW })).toEqual([{ ...older, takenBackAt: NOW }]);
  const taken = one({ takenBackAt: NOW + 7 });
  expect(qt.listed([taken], [], { b1: NOW })).toEqual([taken]);
  expect(qt.withOne([older, there], taken)).toEqual([there, taken]);
  expect(qt.withOne(null, older)).toEqual([older]);
});

test("each one's lines", () => {
  const agent = { kind: "agent" as const, id: contracts.AgentId.parse("scout"), name: "Scout" };
  for (const sent of [
    one(),
    one({ by: agent, to: { agents: true, chats: false }, at: NOW - 30 * HOUR }),
    one({ to: { agents: false, chats: true }, at: NOW - 24 * 9 * HOUR, until: null }),
    one({ until: NOW - HOUR }),
    one({ until: NOW }),
    one({ takenBackAt: NOW - 2 * HOUR, until: NOW - HOUR }),
  ]) {
    expect(qt.sentLine(sent, NOW)).toBe(web.sentLine(sent, NOW));
    expect(qt.countsLine(sent, NOW)).toBe(web.countsLine(sent, NOW));
    expect(qt.isOver(sent, NOW)).toBe(contracts.isBroadcastOver(sent, NOW));
  }
  const nameOf = (id: string): string => id.toUpperCase();
  for (let agents = 0; agents < 7; agents += 1)
    for (const chats of [0, 1, 12]) {
      const read = {
        agents: Array.from({ length: agents }, (_, at) => contracts.AgentId.parse(`agent-${at}`)),
        chats,
      };
      expect(qt.readBy(read, nameOf)).toBe(web.readBy(read, nameOf));
    }
});
