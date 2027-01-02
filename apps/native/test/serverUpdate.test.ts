/**
 * The server's update as the app follows it (`serverUpdate.ts`): through the seconds in which the server is gone, with
 * the app put away meanwhile, refused, or begun by another device. The server is a stand-in that is gone and comes back;
 * as with the real link, a read made meanwhile is answered once it is there again.
 */

import { afterEach, expect, test } from "bun:test";
import { type AppClient, LinkLost } from "@omp-app/client";
import { AppFailure, type AppUpdateProgress, type AppUpdates } from "@omp-app/contracts";
import { brand } from "@omp-app/contracts/brand";
import { appState } from "./fakeReactNative";

const { ServerUpdate, serverUpdateWords } = await import("../src/serverUpdate");

const AT = "2026-12-24T12:00:00.000Z";
const failure = (code: "not_found" | "conflict", message: string) =>
  new AppFailure({ code, message, retryable: false });

type Job = AppUpdates["job"];

function server({ old = false }: { old?: boolean } = {}) {
  let listener: (event: { state: string }) => void = () => undefined;
  let back: () => void = () => undefined;
  const state = {
    connectionState: "open",
    installed: "1.0.0",
    job: null as Job,
    progress: null as AppUpdateProgress | null,
    asked: 0,
    up: Promise.resolve(),
    updateApp: (version: string): void => {
      state.job = { version, step: "downloading", at: AT };
    },
  };
  const updates = (): AppUpdates => ({
    installed: state.installed,
    latest: { version: "1.1.0", at: AT },
    checkedAt: AT,
    install: { possible: true },
    job: state.job,
    last: null,
  });
  const read = async <T>(answer: () => T): Promise<T> => {
    state.asked += 1;
    await state.up;
    return answer();
  };
  const port = {
    appUpdates: () => read(updates),
    appUpdateProgress: () =>
      read(() => {
        if (old) throw failure("not_found", "Unknown method appUpdateProgress");
        return state.progress;
      }),
    updateApp: async ({ version }: { version: string }) => {
      state.updateApp(version);
      return updates();
    },
  };
  const link = (next: string) => {
    state.connectionState = next;
    listener({ state: next });
  };
  return {
    state,
    client: {
      port: () => port,
      get connectionState() {
        return state.connectionState;
      },
      onConnectionState: (tell: typeof listener) => {
        listener = tell;
        tell({ state: state.connectionState });
      },
    } as unknown as AppClient,
    goes: () => {
      state.up = new Promise((done) => {
        back = done;
      });
      link("reconnecting");
    },
    comes: () => {
      link("open");
      back();
    },
  };
}

const PACE = { bytes: 1, job: 3 };
const soon = () => new Promise((done) => setTimeout(done, 25));
afterEach(() => appState.set("active"));

test("an update from the tap to the server's return: its share, its install, the server gone, the server back", async () => {
  const { state, client, goes, comes } = server();
  const update = new ServerUpdate(client, PACE);
  const steps: string[] = [];
  update.subscribe(() => {
    const { step } = update.getSnapshot();
    const said = step.kind === "none" ? "" : serverUpdateWords(step);
    if (steps.at(-1) !== said) steps.push(said);
  });
  await update.install("1.1.0");
  state.progress = { version: "1.1.0", step: "downloading", received: 43, total: 100 };
  await soon();
  state.progress = { version: "1.1.0", step: "installing", received: 100, total: 100 };
  state.job = { version: "1.1.0", step: "installing", at: AT };
  await soon();
  goes();
  await soon();
  // The new server runs the release and knows no update under way.
  state.installed = "1.1.0";
  state.job = null;
  state.progress = null;
  comes();
  await soon();
  expect(steps).toEqual([
    `Downloading ${brand.name} 1.1.0…`,
    `Downloading ${brand.name} 1.1.0 (43 %)`,
    `Installing ${brand.name} 1.1.0. The server restarts, and the app reconnects afterwards.`,
    `The server is restarting with ${brand.name} 1.1.0. The app reconnects afterwards.`,
    `The server is running again with ${brand.name} 1.1.0.`,
  ]);
  // It ended: nothing is asked any more.
  const { asked } = state;
  await soon();
  expect(state.asked).toBe(asked);
  update.dismiss();
  expect(update.getSnapshot().step.kind).toBe("none");
});

test("a server that comes back on the release before says that the update did not install", async () => {
  const { state, client, goes, comes } = server();
  const update = new ServerUpdate(client, PACE);
  await update.install("1.1.0");
  goes();
  await soon();
  // Known to be downloading only: it is not said to restart.
  expect(update.getSnapshot().step).toMatchObject({ kind: "downloading", away: true });
  state.job = null;
  comes();
  await soon();
  expect(update.getSnapshot().step).toEqual({
    kind: "failed",
    version: "1.1.0",
    detail: `The server runs ${brand.name} 1.0.0.`,
  });
});

test("an install that failed says why, from a server too old to tell the bytes too", async () => {
  const { state, client } = server({ old: true });
  const update = new ServerUpdate(client, PACE);
  await update.install("1.1.0");
  await soon();
  expect(update.getSnapshot().step).toEqual({
    kind: "downloading",
    version: "1.1.0",
    fraction: null,
    away: false,
  });
  state.job = { version: "1.1.0", step: "failed", at: AT, detail: "No space left." };
  await soon();
  expect(update.getSnapshot().step).toEqual({
    kind: "failed",
    version: "1.1.0",
    detail: "No space left.",
  });
});

test("the app put away asks nothing, and tells how the update ended once it is in front again", async () => {
  const { state, client } = server();
  const update = new ServerUpdate(client, PACE);
  await update.install("1.1.0");
  appState.set("background");
  await soon();
  const { asked } = state;
  state.installed = "1.1.0";
  state.job = null;
  await soon();
  expect(state.asked).toBe(asked);
  appState.set("active");
  await soon();
  expect(update.getSnapshot().step).toEqual({ kind: "back", version: "1.1.0" });
});

test("the answer to Update server lost with the line: the update begun is followed, one not begun is told", async () => {
  const begun = server();
  begun.state.updateApp = (version) => {
    begun.state.job = { version, step: "downloading", at: AT };
    throw new LinkLost("The connection to the server was closed");
  };
  const followed = new ServerUpdate(begun.client, PACE);
  await followed.install("1.1.0");
  expect(followed.getSnapshot().step.kind).toBe("downloading");
  begun.state.job = null;
  await soon();

  const never = server();
  never.state.updateApp = () => {
    throw new LinkLost("The connection to the server was closed");
  };
  const told = new ServerUpdate(never.client, PACE);
  expect(told.install("1.1.0")).rejects.toThrow("The connection to the server was closed");
  await soon();
  expect(told.getSnapshot().step.kind).toBe("none");
});

test("two taps are one update; one that another device began is refused in words and followed", async () => {
  const { state, client } = server();
  const update = new ServerUpdate(client, PACE);
  let begun = 0;
  state.updateApp = (version) => {
    begun += 1;
    state.job = { version, step: "downloading", at: AT };
  };
  await Promise.all([update.install("1.1.0"), update.install("1.1.0")]);
  expect(begun).toBe(1);

  const other = server();
  other.state.updateApp = () => {
    other.state.job = { version: "1.1.0", step: "installing", at: AT };
    throw failure("conflict", "omp-app 1.1.0 is already being installed.");
  };
  const second = new ServerUpdate(other.client, PACE);
  expect(second.install("1.1.0")).rejects.toThrow("is already being installed");
  await soon();
  expect(second.getSnapshot().step.kind).toBe("installing");
  state.job = null;
  other.state.job = null;
  await soon();
});
