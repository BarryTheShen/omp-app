/**
 * What is each page's own, though all pages of a course run in one process: what its device keeps, and what a module
 * holds for as long as its page lives. A page runs as `<device>#<run>` (`whose`); one started anew is another run on the
 * same device.
 */
import { mock } from "bun:test";
import { whose } from "./clock";

/** The runs of a page that are over: what one still does here is kept nowhere, as a page that ended does nothing. */
export const over = new Set<string>();
export const device = (): string => (whose.getStore() ?? "").split("#")[0] ?? "";
/** What the device of the page that runs keeps, of all that `of` holds. */
export function mine<T>(of: Map<string, Map<string, T>>): Map<string, T> {
  if (over.has(whose.getStore() ?? "")) return new Map();
  const kept = of.get(device()) ?? new Map<string, T>();
  of.set(device(), kept);
  return kept;
}

/*
 * What a module keeps for as long as its page lives is each run's own: all pages of a course are in one process. A value
 * of such a module stands for that of the run it is used in.
 */
type Module = Record<string, unknown>;
const forgets: (() => void)[] = [];
let modules = 0;
const isClass = (of: unknown): boolean =>
  typeof of === "function" && /^class\b/.test(Function.prototype.toString.call(of));
export function ownFor(path: string): void {
  const first = require(`${path}?of-nobody`) as Module;
  const own = new Map<string, Module>();
  const mine = (): Module => {
    const run = whose.getStore() ?? "";
    let has = own.get(run);
    if (has === undefined) {
      modules += 1;
      has = require(`${path}?${modules}`) as Module;
      own.set(run, has);
    }
    return has;
  };
  const stands = ([name, value]: [string, unknown]): [string, unknown] => {
    if (isClass(value)) return [name, value];
    if (typeof value === "function")
      return [
        name,
        (...args: unknown[]) => (mine()[name] as (...of: unknown[]) => unknown)(...args),
      ];
    if (typeof value !== "object" || value === null) return [name, value];
    /** By whose it is: two runs' own may share a class of another module. */
    const bound = new WeakMap<object, WeakMap<object, unknown>>();
    return [
      name,
      new Proxy(value, {
        get: (_, key) => {
          const of = mine()[name] as Record<PropertyKey, unknown>;
          const made = bound.get(of) ?? new WeakMap<object, unknown>();
          bound.set(of, made);
          const field = of[key];
          if (typeof field !== "function") return field;
          if (!made.has(field)) made.set(field, field.bind(of));
          return made.get(field);
        },
      }),
    ];
  };
  mock.module(path, () => Object.fromEntries(Object.entries(first).map(stands)));
  forgets.push(() => own.clear());
}

/** No page has run yet: a course begins. */
export function newRuns(): void {
  over.clear();
  for (const forget of forgets) forget();
}
