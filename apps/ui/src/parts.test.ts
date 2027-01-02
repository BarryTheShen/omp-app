import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { fetchPart, letNewerTakeOver, PartLost } from "./parts";

const told = vi.hoisted(() => vi.fn());
vi.mock("./pageReload", () => ({ tellOfPart: told }));

/** The browser's locks, of one name: shared ones side by side, the other kind alone, each asked for in turn. */
function locks() {
  let shared = 0;
  let alone = false;
  const free = new Set<() => void>();
  const until = async (ready: () => boolean): Promise<void> => {
    while (!ready()) await new Promise<void>((resolve) => free.add(resolve));
  };
  const letGo = (): void => {
    for (const next of [...free]) next();
    free.clear();
  };
  return {
    request: async (
      _name: string,
      how: { mode?: "shared"; ifAvailable?: boolean },
      work: (lock: unknown) => Promise<unknown>,
    ): Promise<unknown> => {
      if (how.mode === "shared") {
        if (alone) await until(() => !alone);
        shared += 1;
        return work({}).finally(() => {
          shared -= 1;
          letGo();
        });
      }
      if (alone || shared > 0) return work(null);
      alone = true;
      return work({}).finally(() => {
        alone = false;
        letGo();
      });
    },
  };
}

/** A worker that waits for its turn, as the page sees it. */
function waitingWorker() {
  const heard: unknown[] = [];
  const listeners = new Set<() => void>();
  const worker = {
    state: "installed",
    postMessage: (message: unknown) => heard.push(message),
    addEventListener: (_type: string, listener: () => void) => void listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => void listeners.delete(listener),
  };
  const registration = { installing: null, waiting: worker as unknown, addEventListener: vi.fn() };
  return {
    heard,
    registration: registration as unknown as ServiceWorkerRegistration,
    becomes: (state: string) => {
      worker.state = state;
      registration.waiting = null;
      for (const listener of [...listeners]) listener();
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("navigator", { locks: locks() });
  vi.stubGlobal("window", { setTimeout, clearTimeout });
  told.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the app's parts and the worker they come through", () => {
  test("a newer worker waits for the part on its way, and the next part waits for the worker", async () => {
    let come = (_part: string): void => undefined;
    const first = fetchPart("dashboard", () => new Promise<string>((resolve) => (come = resolve)));
    const newer = waitingWorker();
    letNewerTakeOver(newer.registration);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(newer.heard).toEqual([]);

    come("dashboard");
    expect(await first).toBe("dashboard");
    await vi.advanceTimersByTimeAsync(5_000);
    expect(newer.heard).toEqual([{ type: "omp-app:take-over" }]);

    const load = vi.fn(async () => "settings");
    const next = fetchPart("settings", load);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(load).not.toHaveBeenCalled();
    newer.becomes("activated");
    expect(await next).toBe("settings");
  });

  test("a worker that does not take over holds no part back for good", async () => {
    const newer = waitingWorker();
    letNewerTakeOver(newer.registration);
    await vi.advanceTimersByTimeAsync(0);
    const part = fetchPart("settings", async () => "settings");
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await part).toBe("settings");
  });

  test("a part that did not come is asked for once more; the log hears of it", async () => {
    // Safari: asked for again, and there.
    const answers = ["lost", "dashboard"];
    const load = vi.fn(async () => {
      const answer = answers.shift() ?? "";
      if (answer === "lost") throw new TypeError("Importing a module script failed.");
      return answer;
    });
    expect(await fetchPart("dashboard", load)).toBe("dashboard");
    expect(told.mock.calls).toEqual([["dashboard", "lost", 0]]);
  });

  test("one that then fails at once is one the browser no longer asks for; on a line that is down it is not", async () => {
    const failure = async (...times: number[]): Promise<PartLost> => {
      const load = async () => {
        await new Promise((resolve) => setTimeout(resolve, times.shift() ?? 0));
        throw new TypeError("Importing a module script failed.");
      };
      const lost = fetchPart("pdf", load).catch((why: unknown) => why);
      await vi.advanceTimersByTimeAsync(5_000);
      return (await lost) as PartLost;
    };
    const remembered = await failure(900, 0);
    expect([remembered instanceof PartLost, remembered.remembered]).toEqual([true, true]);
    expect(remembered.message).toBe("Could not load pdf. Importing a module script failed.");
    expect((await failure(900, 900)).remembered).toBe(false);
    expect(told.mock.calls).toEqual([
      ["pdf", "lost", 900],
      ["pdf", "remembered", 900],
      ["pdf", "lost", 900],
    ]);
  });
});
