import { type PersistentChat, type SessionFile, ThreadId } from "@omp-app/contracts";
import { describe, expect, test } from "vitest";
import { lastingChats, withOwnRows } from "./persistentChats";

const id = (name: string) => ThreadId.parse(name);
const row = (name: string, title = name) =>
  ({ id: id(name), displayTitle: title }) as unknown as SessionFile;
const told: readonly PersistentChat[] = ["net", "list"].map((name, at) => ({
  chat: id(name),
  since: at,
  session: row(name),
  toAll: false,
}));
const names = (chats: ReturnType<typeof lastingChats>) => chats.map(({ chat }) => chat);

describe("the persistent agents a list shows", () => {
  test("are the server's until something is pressed; one pressed in stands last, one pressed out is gone", () => {
    expect(lastingChats(told, [])).toBe(told);
    expect(names(lastingChats(told, [{ on: id("new"), as: true }]))).toEqual([
      "net",
      "list",
      "new",
    ]);
    expect(names(lastingChats(told, [{ on: id("net"), as: false }]))).toEqual(["list"]);
    // The server has it by now, and the press is still held.
    expect(names(lastingChats(told, [{ on: id("net"), as: true }]))).toEqual(["net", "list"]);
    // In and out again before the first was answered.
    expect(
      names(
        lastingChats(told, [
          { on: id("new"), as: true },
          { on: id("new"), as: false },
        ]),
      ),
    ).toEqual(["net", "list"]);
  });

  test("may message everyone from the press on that allows it", () => {
    const may = (chats: ReturnType<typeof lastingChats>) => chats.map(({ toAll }) => toAll);
    expect(may(lastingChats(told, [], [{ on: id("list"), as: true }]))).toEqual([false, true]);
    // One just pressed in, before the server has it.
    expect(
      may(lastingChats(told, [{ on: id("new"), as: true }], [{ on: id("new"), as: true }])),
    ).toEqual([false, false, true]);
  });

  test("take the feature requests from the press on, instead of the one before", () => {
    const takes = (chats: ReturnType<typeof lastingChats>) => chats.map(({ requests }) => requests);
    const server = told.map((each, at) => ({ ...each, requests: at === 0 }));
    expect(takes(lastingChats(server, [], [], [{ on: id("list"), as: true }]))).toEqual([
      false,
      true,
    ]);
    expect(takes(lastingChats(server, [], [], [{ on: id("net"), as: false }]))).toEqual([
      false,
      false,
    ]);
    // A server from before tells of none, and has no entry for it.
    expect(takes(lastingChats(told, [], [], [{ on: id("net"), as: true }]))).toEqual([
      undefined,
      undefined,
    ]);
  });

  test("have the row of the app's own list where it has one", () => {
    const pressedIn = lastingChats(told, [{ on: id("new"), as: true }]);
    const rows = withOwnRows(pressedIn, [row("net", "Network"), row("new", "New one")]);
    expect(rows.map(({ session }) => session?.displayTitle)).toEqual([
      "Network",
      "list",
      "New one",
    ]);
  });
});
