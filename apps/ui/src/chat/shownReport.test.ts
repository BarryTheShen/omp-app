import type { AppClient } from "@omp-app/client";
import type { ShownAnswer, ShownReport, ThreadId } from "@omp-app/contracts";
import { expect, test, vi } from "vitest";
import { ShownSaid } from "./shownReport";

const threadId = "chat-1" as ThreadId;

function setUp(where?: ShownAnswer["behind"][number]["where"]) {
  const said: ShownReport[] = [];
  const view = { arrived: 0, drawn: true, live: true };
  const catchUp = vi.fn();
  const client = {
    connectionState: "open",
    hasCapability: () => true,
    port: () => ({
      reportShown: async (report: ShownReport): Promise<ShownAnswer> => {
        said.push(report);
        return { behind: where === undefined ? [] : [{ threadId, where, by: 3, ms: 20_000 }] };
      },
    }),
  } as unknown as AppClient;
  const shown = new ShownSaid({
    client,
    device: "browser-gecko",
    now: () => (view.live ? { threadId, arrived: view.arrived } : null),
    drawn: () => view.drawn,
    catchUp,
  });
  return { shown, said, view, catchUp };
}

test("says the newest event on the screen, which is not the newest that arrived while the view has yet to draw it", async () => {
  const { shown, said, view } = setUp();
  view.arrived = 7;
  shown.note();
  await shown.say();
  view.arrived = 9;
  view.drawn = false;
  await shown.say();
  view.drawn = true;
  await shown.say();
  expect(said.map(({ chats }) => [chats[0]?.shown, chats[0]?.arrived])).toEqual([
    [7, 7],
    [7, 9],
    [9, 9],
  ]);
});

test("a chat that is not live says nothing", async () => {
  const { shown, said, view } = setUp();
  view.live = false;
  await shown.say();
  expect(said).toEqual([]);
});

test("a chat the server finds behind is put right, once a minute at most, but not one whose events are on their way", async () => {
  const lost = setUp("lost");
  await lost.shown.say();
  await lost.shown.say();
  expect(lost.catchUp.mock.calls).toEqual([["lost"]]);
  const slow = setUp("waiting");
  await slow.shown.say();
  expect(slow.catchUp).not.toHaveBeenCalled();
});
