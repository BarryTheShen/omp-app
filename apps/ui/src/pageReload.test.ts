import type { ClientTraceReport } from "@omp-app/contracts";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  GIVE_UP_AFTER_MS,
  RETRY_AFTER_MS,
  type ReloadDeps,
  traceReloads,
  watchReload,
} from "./pageReload";

/** A page whose reload never lands: a clock moved by hand, and what the reload did to it. */
function stalledPage() {
  let now = 1_000;
  const timers: { at: number; run: () => void }[] = [];
  const did: string[] = [];
  const kept: unknown[] = [];
  const deps: ReloadDeps = {
    reload: () => did.push("reload"),
    replace: (href) => did.push(`replace ${href}`),
    href: () => "https://app.example/#chat=abc",
    now: () => now,
    later: (run, ms) => timers.push({ at: now + ms, run }),
    keep: (started) => kept.push(started),
    tell: (stage, _how, marks) => did.push(`tell ${stage} ${JSON.stringify(marks)}`),
    askToReopen: () => did.push("ask to reopen"),
  };
  const advance = (ms: number): void => {
    const until = now + ms;
    for (;;) {
      const due = timers.filter((timer) => timer.at <= until).sort((a, b) => a.at - b.at)[0];
      if (due === undefined) break;
      timers.splice(timers.indexOf(due), 1);
      now = due.at;
      due.run();
    }
    now = until;
  };
  return { deps, did, kept, advance };
}

describe("a watched reload", () => {
  test("that never lands is tried afresh after 8 s, keeping the address, then asks to reopen at 20 s", () => {
    const page = stalledPage();
    watchReload("closed", page.deps);
    expect(page.did).toEqual(["tell start {}", "reload"]);

    page.advance(RETRY_AFTER_MS - 1);
    expect(page.did).toHaveLength(2);
    page.advance(1);
    expect(page.did.slice(2)).toEqual([
      `tell stalled {"after_ms":${RETRY_AFTER_MS}}`,
      `replace https://app.example/?reload=${1_000 + RETRY_AFTER_MS}#chat=abc`,
    ]);
    expect(page.kept.at(-1)).toEqual({ at: 1_000, how: "closed", retried: true });

    page.advance(GIVE_UP_AFTER_MS - RETRY_AFTER_MS);
    expect(page.did.slice(4)).toEqual([
      `tell stuck {"after_ms":${GIVE_UP_AFTER_MS}}`,
      "ask to reopen",
    ]);
  });
});

describe("the next page", () => {
  const storage = () => {
    const kept = new Map<string, string>();
    return {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
      removeItem: (key: string) => void kept.delete(key),
    };
  };
  let tab = storage();
  let browser = storage();
  beforeEach(() => {
    vi.useFakeTimers({ now: 1_000_000 });
    tab = storage();
    browser = storage();
    vi.stubGlobal("sessionStorage", tab);
    vi.stubGlobal("localStorage", browser);
    vi.stubGlobal("navigator", { onLine: true, userAgent: "" });
    vi.stubGlobal("document", { visibilityState: "visible" });
    vi.stubGlobal("window", {
      location: { href: "https://app.example/" },
      matchMedia: () => ({ matches: false }),
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  /** What a page that opens now tells: its traces, and the waits its person had. */
  function opens(): { traces: [string, number | undefined][]; waits: [string, number][] } {
    const traces: ClientTraceReport[] = [];
    const waits: [string, number][] = [];
    traceReloads(
      (trace) => traces.push(trace),
      (name, ms) => waits.push([name, ms]),
    )();
    return {
      traces: traces.map((one) => [
        one.supported.slice(1, 3).join(" "),
        one.marks["took_ms"] ?? one.marks["since_ms"],
      ]),
      waits,
    };
  }
  const press = (): void => {
    const started = JSON.stringify({ at: Date.now(), how: "keep-chat" });
    tab.setItem("omp-app:reload", started);
    browser.setItem("omp-app:reload-started", started);
  };

  test("says how long the reload it comes from took, once", () => {
    press();
    vi.advanceTimersByTime(2_500);
    expect(opens()).toEqual({ traces: [["landed keep-chat", 2_500]], waits: [["reload", 2_500]] });
    expect(opens()).toEqual({ traces: [], waits: [] });
  });

  test("opened after its person closed one that never came back, says that", () => {
    press();
    vi.advanceTimersByTime(45_000);
    // Another window: a tab's own storage went with it.
    tab.removeItem("omp-app:reload");
    expect(opens()).toEqual({
      traces: [["never-landed keep-chat", 45_000]],
      waits: [["reload (closed before it came)", 45_000]],
    });
    expect(opens()).toEqual({ traces: [], waits: [] });
  });

  test("a day later it says so too, but not that they waited a day", () => {
    press();
    vi.advanceTimersByTime(24 * 3_600_000);
    tab.removeItem("omp-app:reload");
    expect(opens()).toEqual({
      traces: [["never-landed keep-chat", 24 * 3_600_000]],
      waits: [],
    });
  });
});
