import { describe, expect, test } from "bun:test";
import * as contracts from "../src/index";

interface AnyPort {
  readonly name: string;
  readonly methods: Readonly<
    Record<string, { readonly result: { safeParse(value: unknown): { success: boolean } } }>
  >;
}
const ports = new Map(
  (Object.values(contracts) as readonly unknown[])
    .filter(
      (value): value is AnyPort =>
        typeof value === "object" && value !== null && "name" in value && "methods" in value,
    )
    .map((port) => [port.name, port]),
);
const methods = [...ports.values()].flatMap((port) =>
  Object.keys(port.methods).map((method) => `${port.name}.${method}`),
);
const { again, once } = contracts.CALLS_BY_TRIES;

describe("a call whose answer the link lost", () => {
  test("every method of every port says whether it is made again by itself or, and why, only once", () => {
    const listed = [...again, ...once.flatMap(({ calls }) => calls)];
    expect(methods.length).toBeGreaterThan(150);
    // A new method: put it in one of the lists of `src/ports/again.ts`. Asked twice, does it do what asking once does?
    expect(methods.filter((method) => !listed.includes(method))).toEqual([]);
    expect(listed.filter((method) => !methods.includes(method))).toEqual([]);
    expect(listed.filter((method, place) => listed.indexOf(method) !== place)).toEqual([]);
  });

  test("of what a chat asks omp, what reads or sets is made again, and what does something is not", () => {
    const again = (method: string) =>
      contracts.askedAgain("A0.chatSession", "request", { threadId: "t", method, params: {} });
    for (const method of [
      "get_state",
      "get_login_providers",
      "set_model",
      "use_role_model",
      "extension_completions",
      // The start of the reply being written: without its answer none of it shows.
      "live_events",
    ])
      expect([method, again(method)]).toEqual([method, true]);
    for (const method of ["prompt", "steer", "abort", "bash", "compact", "cycle_thinking_level"])
      expect([method, again(method)]).toEqual([method, false]);
  });

  test("one that is done when it finds nothing there answers nothing: the client answers for it", () => {
    const gone = again.filter((call) => {
      const at = call.lastIndexOf(".");
      return contracts.goneIsDone(call.slice(0, at), call.slice(at + 1));
    });
    expect(gone).toContain("A0.chatSession.answer");
    for (const call of gone) {
      const at = call.lastIndexOf(".");
      const method = ports.get(call.slice(0, at))?.methods[call.slice(at + 1)];
      expect(method?.result.safeParse(null).success).toBe(true);
    }
  });
});
