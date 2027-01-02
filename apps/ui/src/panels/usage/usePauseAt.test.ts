import { expect, test } from "vitest";
import { writePauseAt } from "./usePauseAt";

/** The mark and the budget as the server would hold them, with every state they went through. */
function chatWith(mark: number | null, budget: number | null) {
  const now = { mark, budget };
  const states: (typeof now)[] = [];
  const write = async (next: Partial<typeof now>) => {
    Object.assign(now, next);
    states.push({ ...now });
  };
  return {
    now,
    states,
    chat: {
      setUsagePause: (percent: number | null) => write({ mark: percent }),
      setUsageBudget: (percent: number | null) => write({ budget: percent }),
    },
  };
}

test.each([
  ["limit", 90, { mark: 90, budget: null }],
  ["share", 30, { mark: null, budget: 30 }],
  ["off", 95, { mark: null, budget: null }],
] as const)(
  "%s leaves only that one set, whichever were set before",
  async (to, percent, after) => {
    for (const [mark, budget] of [
      [null, null],
      [80, null],
      [null, 20],
      [80, 20],
    ] as const) {
      const { chat, now } = chatWith(mark, budget);
      await writePauseAt(chat, to, percent, { mark, budget }, () => undefined);
      expect(now).toEqual(after);
    }
  },
);

test("from one limit to the other the chat is never without one", async () => {
  const { chat, states } = chatWith(80, null);
  await writePauseAt(chat, "share", 30, { mark: 80, budget: null }, () => undefined);
  expect(states.every(({ mark, budget }) => mark !== null || budget !== null)).toBe(true);
});
