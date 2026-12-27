import type { AppClient } from "@omp-app/client";
import type { HarnessInfo, SessionRunningChanged } from "@omp-app/contracts";
import { expect, test } from "vitest";
import { harnessOf } from "../chat/harness";
import { followRunning } from "./followRunning";

const OMP: HarnessInfo = { id: "omp", name: "omp", version: "19.8.14" };
const OTHER: HarnessInfo = { id: "echo", name: "Echo", version: null, methods: ["prompt"] };
const settled = () => new Promise((next) => setTimeout(next, 0));

/** A link whose server tells of chats beginning and ending their turns, by event. */
function link(harnesses: HarnessInfo[]) {
  const server = { harnesses };
  const followed = new Map<string, (change: SessionRunningChanged) => void>();
  const states = new Set<() => void>();
  const client = {
    get harnesses() {
      return server.harnesses;
    },
    subscribe: async (_port: unknown, event: string) => ({
      onEvent: (listener: (change: SessionRunningChanged) => void) => {
        followed.set(event, listener);
        return () => void followed.delete(event);
      },
      unsubscribe: async () => undefined,
    }),
    onConnectionState: (listener: () => void) => {
      states.add(listener);
      listener();
      return () => states.delete(listener);
    },
  } as unknown as AppClient;
  return {
    client,
    followed,
    welcome: (named: HarnessInfo[]) => {
      server.harnesses = named;
      for (const listener of states) listener();
    },
  };
}

test("others' chats are heard of once the server runs any, each known as theirs, and each once", async () => {
  const { client, followed, welcome } = link([OMP]);
  const heard: string[] = [];
  const stop = followRunning(client, (change) => heard.push(change.id));
  await settled();
  expect([...followed.keys()]).toEqual(["runningChanged"]);
  // The welcome of a server that runs both, and of the same one after a dropped line.
  welcome([OMP, OTHER]);
  welcome([OMP, OTHER]);
  await settled();
  expect([...followed.keys()]).toEqual(["runningChanged", "otherRunningChanged"]);
  followed.get("runningChanged")?.({ id: "omps" } as SessionRunningChanged);
  followed.get("otherRunningChanged")?.({
    id: "echos",
    harness: "echo",
  } as unknown as SessionRunningChanged);
  expect(heard).toEqual(["omps", "echos"]);
  expect([harnessOf("omps"), harnessOf("echos")]).toEqual([undefined, "echo"]);
  stop();
  expect(followed.size).toBe(0);
});
