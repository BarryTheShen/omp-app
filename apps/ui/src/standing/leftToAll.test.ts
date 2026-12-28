import type { Broadcast } from "@omp-app/contracts";
import { beforeEach, expect, test, vi } from "vitest";
import { UNSENT_FOR_MS } from "../chat/unsent";
import { keepLastSeenIn } from "../lastSeen";
import { changedToAll, newToAll, type ToAllTyped } from "./toAll";

const files = new Map<string, string>();
const storage = {
  getItem: (key: string) => files.get(key) ?? null,
  setItem: (key: string, value: string) => void files.set(key, value),
  removeItem: (key: string) => void files.delete(key),
};
/** The app as it starts: what this device keeps is there, and nothing of the run before. */
async function start() {
  vi.resetModules();
  const { keepLastSeenIn: keep } = await import("../lastSeen");
  keep(storage);
  return import("./leftToAll");
}

const typed: ToAllTyped = changedToAll(newToAll(), { text: " The office is closed on Friday. " });
/** A server that answers as `answer` does; what it was sent. */
function server(answer: () => Promise<unknown>) {
  const got: { readonly text: string; readonly call: string }[] = [];
  const client = {
    hasCapability: () => true,
    port: () => ({
      send: (args: { text: string; call: string }) => {
        got.push(args);
        return answer();
      },
    }),
  };
  return { client: client as never, got };
}
const never = () => new Promise<never>(() => undefined);

beforeEach(() => {
  files.clear();
  keepLastSeenIn(storage);
});

test("one that an ended app left on its way goes out as the app starts, as the same message", async () => {
  const first = await start();
  const away = server(never);
  void first.sendToAll(away.client, typed);
  expect(away.got).toHaveLength(1);

  const second = await start();
  const back = vi.fn();
  const there = server(async () => ({ id: "b1" }) as Broadcast);
  second.sendLeftToAll(there.client, back);
  expect(there.got).toMatchObject([
    { text: "The office is closed on Friday.", call: typed.call, to: typed.to },
  ]);
  await vi.waitFor(async () => {
    const third = await start();
    const later = server(never);
    third.sendLeftToAll(later.client, back);
    expect(later.got).toEqual([]);
  });
  expect(back).not.toHaveBeenCalled();
});

test("one on its way in this run is not sent beside itself", async () => {
  const { sendToAll, sendLeftToAll } = await start();
  const away = server(never);
  void sendToAll(away.client, typed);
  sendLeftToAll(away.client, vi.fn());
  expect(away.got).toHaveLength(1);
});

test("one the server refuses then, or from more than a day ago, comes back with its words", async () => {
  const first = await start();
  void first.sendToAll(server(never).client, typed);
  const second = await start();
  const back = vi.fn();
  second.sendLeftToAll(server(() => Promise.reject(new Error("Too many today."))).client, back);
  await vi.waitFor(() =>
    expect(back).toHaveBeenCalledWith(
      expect.objectContaining({ call: typed.call }),
      "Too many today.",
    ),
  );

  void first.sendToAll(server(never).client, typed, Date.now() - UNSENT_FOR_MS - 1);
  const third = await start();
  const { client, got } = server(never);
  third.sendLeftToAll(client, back);
  expect(got).toEqual([]);
  expect(back).toHaveBeenLastCalledWith(
    expect.objectContaining({ text: "The office is closed on Friday." }),
    expect.stringContaining("more than a day ago"),
  );
});
