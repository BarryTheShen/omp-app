/**
 * The app's own hooks, run as a page runs them but without drawing: what a part of a screen returns is looked at, not
 * put anywhere. React's own scheduler draws the parts of all pages in one go, whichever page asked; here each part runs as
 * the page it is of (`whose`), whose device, line and timers it then uses.
 */
import * as React from "react";

interface Cell {
  value?: unknown;
  set?: unknown;
  deps?: readonly unknown[] | undefined;
  stop?: (() => void) | undefined;
  run?: (() => unknown) | null;
  /** When its effect runs among those of one drawing: the lowest first. */
  rank?: number;
}
type Deps = readonly unknown[] | undefined;

const internals = (React as unknown as Record<string, { H: unknown }>)
  .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE as { H: unknown };
let names = 0;
/** How many parts the one that is drawn now is in, within one `Part`. */
let depth = 0;

/**
 * Draws a part within the body of another, as React draws a child: its effects run before those around it. It has to be
 * drawn each time, as a hook is called.
 */
export function drawsIn<Props>(type: unknown, props: Props): unknown {
  const { type: memoed } = type as { readonly type?: unknown };
  depth += 1;
  try {
    return ((memoed ?? type) as (props: Props) => unknown)(props);
  } finally {
    depth -= 1;
  }
}

/** A part of a screen: `body` runs again whenever one of its hooks says so. */
export class Part<T> {
  readonly #cells: Cell[] = [];
  #at = 0;
  #isDue = false;
  #isRunning = false;
  #isGone = false;
  #shown: T | undefined;
  #body: () => T;

  /** `before`: what it takes the place of leaves once this is drawn, and before its effects run. */
  constructor(body: () => T, before?: () => void) {
    this.#body = body;
    this.#runs(before);
  }

  /** What it returned last. */
  get now(): T {
    return this.#shown as T;
  }

  /** It is drawn with other props. */
  becomes(body: () => T): void {
    this.#body = body;
    this.#runs();
  }

  leaves(): void {
    this.#isGone = true;
    // As React lets go of what is gone: the layout's first, each from the outside in.
    const inOrder = [...this.#cells].sort(
      (one, other) =>
        Number((one.rank ?? 0) > 500) - Number((other.rank ?? 0) > 500) ||
        (other.rank ?? 0) - (one.rank ?? 0),
    );
    for (const cell of inOrder) cell.stop?.();
  }

  readonly #due = (): void => {
    if (this.#isDue || this.#isGone) return;
    this.#isDue = true;
    if (!this.#isRunning)
      queueMicrotask(() => {
        if (this.#isDue && !this.#isRunning) this.#runs();
      });
  };

  #runs(drawn?: () => void): void {
    if (this.#isGone) return;
    this.#isRunning = true;
    const before = internals.H;
    internals.H = this.#hooks;
    let shown: T;
    let times = 0;
    try {
      do {
        times += 1;
        if (times > 50) throw new Error("It is drawn over and over");
        this.#isDue = false;
        this.#at = 0;
        shown = this.#body();
      } while (this.#isDue);
    } finally {
      internals.H = before;
    }
    this.#shown = shown;
    drawn?.();
    const due = this.#cells
      .filter((cell) => cell.run != null)
      .sort((one, other) => (one.rank ?? 0) - (other.rank ?? 0));
    for (const cell of due) cell.stop?.();
    for (const cell of due) {
      const stop = cell.run?.();
      cell.run = null;
      cell.stop = typeof stop === "function" ? (stop as () => void) : undefined;
    }
    this.#isRunning = false;
    if (this.#isDue) {
      this.#isDue = false;
      this.#due();
    }
  }

  #cell(first: () => Cell): Cell {
    const at = this.#at;
    this.#at += 1;
    let cell = this.#cells[at];
    if (cell === undefined) {
      cell = first();
      this.#cells[at] = cell;
    }
    return cell;
  }

  #isSame(cell: Cell, deps: Deps): boolean {
    const was = cell.deps;
    return (
      was !== undefined && deps !== undefined && was.every((each, at) => Object.is(each, deps[at]))
    );
  }

  readonly #memo = <V>(make: () => V, deps: Deps): V => {
    const cell = this.#cell(() => ({}));
    if (!this.#isSame(cell, deps)) {
      cell.value = make();
      cell.deps = deps;
    }
    return cell.value as V;
  };

  /** Those of the layout come before all others, and a child's before its parent's. */
  readonly #effect = (run: () => unknown, deps?: Deps, isLayout = false): void => {
    const cell = this.#cell(() => ({ rank: (isLayout ? 0 : 1_000) - depth }));
    // One that is still to run runs as it is by now.
    if (this.#isSame(cell, deps) && cell.run == null) return;
    cell.run = run;
    cell.deps = deps;
  };

  readonly #state = (first: unknown): unknown => {
    const cell = this.#cell(() => {
      const made: Cell = { value: typeof first === "function" ? first() : first };
      made.set = (next: unknown) => {
        const value = typeof next === "function" ? next(made.value) : next;
        if (Object.is(value, made.value)) return;
        made.value = value;
        this.#due();
      };
      return made;
    });
    return [cell.value, cell.set];
  };

  readonly #hooks = {
    useState: this.#state,
    useRef: (value: unknown) => this.#memo(() => ({ current: value }), []),
    useMemo: this.#memo,
    useCallback: (run: unknown, deps: Deps) => this.#memo(() => run, deps),
    useEffect: (run: () => unknown, deps?: Deps) => this.#effect(run, deps),
    useLayoutEffect: (run: () => unknown, deps?: Deps) => this.#effect(run, deps, true),
    useInsertionEffect: (run: () => unknown, deps?: Deps) => this.#effect(run, deps, true),
    useImperativeHandle: (ref: { current: unknown }, make: () => unknown, deps?: Deps) =>
      this.#effect(
        () => {
          ref.current = make();
          return () => {
            ref.current = null;
          };
        },
        deps,
        true,
      ),
    useContext: (context: { readonly _currentValue: unknown }) => context._currentValue,
    use: (context: { readonly _currentValue: unknown }) => context._currentValue,
    useId: () =>
      this.#memo(() => {
        names += 1;
        return `part-${names}`;
      }, []),
    useDebugValue: () => undefined,
    useSyncExternalStore: (
      subscribe: (changed: () => void) => () => void,
      snapshot: () => unknown,
    ) => {
      const cell = this.#cell(() => ({}));
      cell.value = snapshot();
      cell.set = snapshot;
      const looks = (): void => {
        if (!Object.is((cell.set as () => unknown)(), cell.value)) this.#due();
      };
      this.#effect(() => {
        looks();
        return subscribe(looks);
      }, [subscribe]);
      return cell.value;
    },
  };
}

interface Drawn {
  readonly type: unknown;
  readonly key: string | null;
  readonly props: Readonly<Record<string, unknown>>;
}

/** Every element of what a part returned, as far as it is drawn without running the parts in it. */
export function elementsIn(drawn: unknown): Drawn[] {
  if (Array.isArray(drawn)) return drawn.flatMap(elementsIn);
  if (typeof drawn !== "object" || drawn === null || !("props" in drawn)) return [];
  const element = drawn as Drawn;
  return [element, ...elementsIn(element.props.children)];
}
