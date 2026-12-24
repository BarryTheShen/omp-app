import "./fakeReactNative";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { createElement, type ReactNode } from "react";
import { Held } from "../src/held";
import { Sight } from "../src/sight";

const { SightContext, usePart } = await import("../src/inView");

/** The little of a page that React asks for to draw parts that put nothing on it. */
const node = () => ({
  nodeType: 1,
  nodeName: "DIV",
  tagName: "DIV",
  namespaceURI: "http://www.w3.org/1999/xhtml",
  style: {},
  childNodes: [],
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
  appendChild: () => undefined,
  removeChild: () => undefined,
  setAttribute: () => undefined,
});
const page = { ...node(), nodeType: 9, createElement: node, activeElement: null, body: node() };
const was = Object.getOwnPropertyDescriptors(globalThis);

interface Drawing {
  readonly createRoot: (into: object) => {
    readonly render: (what: ReactNode) => void;
    readonly unmount: () => void;
  };
  readonly flushSync: (what: () => void) => void;
}
let drawing: Drawing;

beforeAll(async () => {
  Object.assign(globalThis, {
    document: page,
    window: {
      document: page,
      event: undefined,
      addEventListener: () => undefined,
      HTMLIFrameElement: class {},
    },
  });
  // (Its types are not among the phone app's.)
  const names = ["react-dom/client", "react-dom"];
  const [client, dom] = await Promise.all(names.map((name) => import(name)));
  drawing = { createRoot: client.createRoot, flushSync: dom.flushSync };
});
afterAll(async () => {
  // (React's own work after the last draw still asks for them.)
  await new Promise((done) => setTimeout(done));
  for (const name of ["document", "window"]) {
    const before = was[name];
    if (before === undefined) Reflect.deleteProperty(globalThis, name);
    else Object.defineProperty(globalThis, name, before);
  }
});

const START = { threads: 0, waiting: 0 };

/** Two parts of a screen under `sight`, one that follows all of `store` and one that follows a number of it. */
function drawn(store: Held<typeof START>, sight: Sight) {
  const draws = { whole: 0, waiting: 0 };
  const seen = { whole: START, waiting: 0 };
  const Whole = () => {
    draws.whole++;
    seen.whole = usePart(store, (state) => state);
    return null;
  };
  const Waiting = () => {
    draws.waiting++;
    seen.waiting = usePart(store, (state) => state.waiting);
    return null;
  };
  const root = drawing.createRoot({ ...node(), ownerDocument: page });
  drawing.flushSync(() =>
    root.render(
      createElement(
        SightContext.Provider,
        { value: sight },
        createElement(Whole),
        createElement(Waiting),
      ),
    ),
  );
  const count = (what: () => void) => {
    const before = { ...draws };
    drawing.flushSync(what);
    return { whole: draws.whole - before.whole, waiting: draws.waiting - before.waiting };
  };
  return { count, seen, stop: () => drawing.flushSync(() => root.unmount()) };
}

test("a part is drawn for the news of what it shows, and for no other", () => {
  const store = new Held(START);
  const { count, stop } = drawn(store, new Sight());
  expect(count(() => store.change({ threads: 1 }))).toEqual({ whole: 1, waiting: 0 });
  expect(count(() => store.change({ waiting: 2 }))).toEqual({ whole: 1, waiting: 1 });
  expect(count(() => store.change({ waiting: 2 }))).toEqual({ whole: 0, waiting: 0 });
  stop();
});

test("a covered part is drawn for nothing, and once with all of it as it is seen again", () => {
  const store = new Held(START);
  const screen = new Sight();
  const { count, seen, stop } = drawn(store, new Sight(screen));
  expect(count(() => screen.hide("covered", true))).toEqual({ whole: 0, waiting: 0 });
  for (let news = 1; news <= 20; news++)
    expect(count(() => store.change({ threads: news }))).toEqual({ whole: 0, waiting: 0 });
  expect(seen.whole.threads).toBe(0);
  expect(count(() => screen.hide("covered", false))).toEqual({ whole: 1, waiting: 0 });
  expect(seen.whole.threads).toBe(20);
  // Covered and seen again with no news between: as it was.
  expect(count(() => screen.hide("covered", true))).toEqual({ whole: 0, waiting: 0 });
  expect(count(() => screen.hide("covered", false))).toEqual({ whole: 0, waiting: 0 });
  stop();
});

test("a part hidden for two reasons is seen once neither holds", () => {
  const screen = new Sight();
  const chat = new Sight(screen);
  const told: boolean[] = [];
  chat.subscribe(() => told.push(chat.now()));
  chat.hide("details", true);
  screen.hide("covered", true);
  chat.hide("details", false);
  expect(chat.now()).toBe(false);
  screen.hide("covered", false);
  expect(chat.now()).toBe(true);
  expect(told.at(-1)).toBe(true);
});
