import { afterAll, beforeAll, expect, test } from "bun:test";
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import type { Desktop, Item, Which } from "./desktop";
import { longChat } from "./doings";
import { filled, HAS_OWN, type Own, openOwn } from "./own";
import { until } from "./server";

/**
 * How long it takes until another place shows: from the press to its words on screen, and how long the window stood
 * still meanwhile. OMP_TEST_BACK is what goes back to the place before (`alt+Left`).
 */
const TIMES = Number(process.env.OMP_TEST_TIMES ?? 10);
const BACK = process.env.OMP_TEST_BACK ?? "alt+Left";
const LEAVE = process.env.OMP_TEST_LEAVE ?? "alt+Left";
const CHATS = 8;

if (!HAS_OWN) test.skip("needs OMP_TEST_DATA", () => {});
else {
  let own: Own;
  beforeAll(async () => {
    own = await openOwn();
    for (let at = 1; at <= CHATS; at += 1) {
      await own.app.newChat();
      await own.app.say(`long_reply_probe ${at}`);
      await until(
        "the answer",
        async () => filled(await own.app.see(), await own.app.transcript()) > 0.15,
        60_000,
      );
      await own.app.one({ id: "send-button", name: "Send" }, 60_000);
      await own.app.settle();
    }
  }, 300_000);
  afterAll(async () => own?.close(), 60_000);

  const middle = (all: number[]): number =>
    [...all].sort((a, b) => a - b)[Math.floor(all.length / 2)] as number;
  async function measured(
    name: string,
    ready: (app: Desktop, time: number) => Promise<unknown>,
    go: (app: Desktop, time: number) => Promise<unknown> | void,
    there: (items: readonly Item[], time: number) => boolean,
  ): Promise<void> {
    const { app } = own;
    const took: number[] = [];
    const still: number[] = [];
    for (let time = 0; time < TIMES; time += 1) {
      await ready(app, time);
      await app.settle();
      await app.stood();
      const from = performance.now();
      await go(app, time);
      await until(`${name}: its words`, async () => there(await app.see(), time), 15_000, 5);
      took.push(performance.now() - from);
      await app.settle();
      still.push(await app.stood());
    }
    const said = `${name}: ${middle(took).toFixed(0)} ms, stood still ${middle(still)} ms (longest ${Math.max(...still)}); each ${took.map((one) => one.toFixed(0)).join(" ")}\n`;
    appendFileSync(join(process.env.OMP_TEST_OUT ?? ".", "moves.txt"), said);
    expect(took).toHaveLength(TIMES);
  }
  const shown = (items: readonly Item[], words: RegExp): boolean => {
    const chat = items.find((item) => item.id === "transcript");
    if (chat === undefined || filled(items, chat) < 0.15) return false;
    const said = items.some((item) => /^long_reply_probe \d$/.test(item.text ?? ""));
    return words === LONG ? !said : items.some((item) => words.test(item.text ?? ""));
  };
  const LONG = /The long chat/;
  const small = (time: number): RegExp => new RegExp(`^long_reply_probe ${(time % CHATS) + 1}$`);
  /** The newest stands first in the list; all have the name the stand-in model gives. */
  const row = (time: number): Which => ({
    kind: "ChatListRow",
    name: /Fake chat title marker|long_reply_probe/,
    at: CHATS - 1 - (time % CHATS),
  });
  const press = async (app: Desktop, which: Which): Promise<void> =>
    app.press(await app.still(which));

  test(
    "the long chat from the list",
    () =>
      measured(
        "the long chat from the list",
        (app, time) => press(app, row(time)),
        (app) => app.press({ kind: "ChatListRow", name: LONG }),
        (items) => shown(items, LONG),
      ),
    300_000,
  );
  test(
    "a small chat from the list",
    () =>
      measured(
        "a small chat from the list",
        (app) => press(app, { kind: "ChatListRow", name: LONG }),
        (app, time) => app.press(row(time)),
        (items, time) => shown(items, small(time)),
      ),
    300_000,
  );
  test(
    "back to one of the last eight",
    () =>
      measured(
        "back to one of the last eight",
        async (app, time) => {
          if (time % (CHATS - 1) === 0) {
            for (let at = 0; at < CHATS; at += 1) {
              await press(app, row(at));
              await app.settle();
            }
          }
        },
        (app) => app.key(BACK),
        (items, time) => shown(items, small(CHATS - 2 - (time % (CHATS - 1)))),
      ),
    300_000,
  );
  test(
    "back to the long chat",
    () =>
      measured(
        "back to the long chat",
        async (app, time) => {
          await longChat(app);
          await app.settle();
          await press(app, row(time));
        },
        (app) => app.key(BACK),
        (items) => shown(items, LONG),
      ),
    300_000,
  );
  test(
    "the dashboard",
    () =>
      measured(
        "the dashboard",
        async (app, time) => {
          if (time > 0) app.key(LEAVE);
          await app.gone({ id: "dashboard" });
          if (time === 0) await longChat(app);
        },
        (app) => app.key("ctrl+shift+d"),
        (items) => {
          const board = items.find((item) => item.id === "dashboard");
          return board !== undefined && filled(items, board) > 0.15;
        },
      ),
    300_000,
  );
}
