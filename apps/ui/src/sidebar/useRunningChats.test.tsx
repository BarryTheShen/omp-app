// @vitest-environment jsdom
import type { AppClient } from "@omp-app/client";
import type { RunningChat } from "@omp-app/contracts";
import { AppFailure } from "@omp-app/contracts";
import { beforeEach, expect, it } from "vitest";
import { harnessOf } from "../chat/harness";
import { forgetLastSeen } from "../lastSeen";
import { testPage } from "../testPage";
import { useRunningChats } from "./useRunningChats";

beforeEach(forgetLastSeen);

const chat = (threadId: string) =>
  ({ threadId, folder: "/shed", title: null, sessionFile: null, state: "idle" }) as RunningChat;
const NAMED = [{ id: "omp" }, { id: "pi" }];

/** A page that shows the running chats of a server whose ports answer as given. */
async function running(port: object, { hub = false, harnesses = NAMED } = {}) {
  const client = {
    harnesses,
    connectionState: "open",
    hasCapability: (key: string) => hub && key === "host.status",
    port: () => port,
    subscribe: async () => ({ onEvent: () => () => undefined, unsubscribe: async () => undefined }),
    onOutage: () => () => undefined,
    onConnectionState: () => () => undefined,
    onResync: () => () => undefined,
  } as unknown as AppClient;
  const shown: (readonly RunningChat[])[] = [];
  const List = () => {
    shown.push(useRunningChats(client));
    return null;
  };
  const { now } = await testPage(<List />);
  await now(() => undefined);
  return { last: () => shown.at(-1) };
}

it("a running chat of another folder is known as its program's, from the server's status", async () => {
  const sections = {
    running: { chats: [chat("hub-omp"), chat("hub-pi")] },
    "running-harnesses": { "hub-pi": "pi" },
  };
  const { last } = await running({ read: async () => ({ sections, seq: 1 }) }, { hub: true });
  expect(last()).toEqual([chat("hub-omp"), { ...chat("hub-pi"), harness: "pi" }]);
  expect([harnessOf("hub-omp"), harnessOf("hub-pi")]).toEqual([undefined, "pi"]);
});

it("a server without a status is asked to name them; one that went back to a release from before, without the word", async () => {
  const asked: unknown[] = [];
  const { last } = await running({
    list: async (args: object) => {
      asked.push(args);
      return { chats: [{ ...chat("list-pi"), harness: "pi" }] };
    },
  });
  expect(asked).toEqual([{ harnesses: true }]);
  expect([last()?.length, harnessOf("list-pi")]).toEqual([1, "pi"]);

  forgetLastSeen();
  const older: unknown[] = [];
  const kept = [...NAMED];
  const page = await running(
    {
      list: async (args: object) => {
        older.push(args);
        if (!("harnesses" in args)) return { chats: [chat("old")] };
        // Its welcome, which names omp alone.
        kept.length = 1;
        throw new AppFailure({ code: "invalid_args", message: "harnesses", retryable: false });
      },
    },
    { harnesses: kept },
  );
  expect(older).toEqual([{ harnesses: true }, {}]);
  expect(page.last()).toEqual([chat("old")]);
});
