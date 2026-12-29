// @vitest-environment jsdom
import type { AppClient } from "@omp-app/client";
import type { ThreadId } from "@omp-app/contracts";
import { beforeEach, expect, it } from "vitest";
import { forgetLastSeen } from "../../lastSeen";
import { testPage } from "../../testPage";
import { useBudget } from "./useBudget";

let limits: () => void;
let refused: boolean;
let slow: Promise<void> | undefined;
const client = {
  onOutage: () => () => undefined,
  port: () => ({}),
  subscribe: async () => ({
    onEvent: (listener: () => void) => {
      limits = listener;
      return () => undefined;
    },
    unsubscribe: async () => undefined,
  }),
} as unknown as AppClient;
const chat = {
  threadId: "t1",
  usageShares: async () => ({ providers: [] }),
  usageBudgets: async () => {
    await slow;
    if (refused) throw new Error("The server is busy.");
    return { budgets: [{ threadId: "t1" as ThreadId, percent: 30 }] };
  },
};
let now: ReturnType<typeof useBudget>;
function Panel() {
  now = useBudget(client, chat as never);
  return null;
}
beforeEach(() => {
  forgetLastSeen();
  refused = false;
  slow = undefined;
});

it("a budget that could not be read is read with the next reading, and its problem goes", async () => {
  refused = true;
  const page = await testPage(<Panel />);
  expect(now.budget).toBeUndefined();
  expect(now.unread).toBe("The server is busy.");
  refused = false;
  await page.now(() => limits());
  expect(now.budget).toBe(30);
  expect(now.unread).toBeNull();
});

it("a panel opened again has the budget at once, also one just set", async () => {
  const page = await testPage(<Panel />);
  await page.now(() => now.setBudget(45));
  const drawn: unknown[] = [];
  function Again() {
    drawn.push(useBudget(client, chat as never).budget);
    return null;
  }
  await testPage(<Again />);
  expect(drawn[0]).toBe(45);
});

it("a budget set while an older one is on its way stands", async () => {
  const page = await testPage(<Panel />);
  const line = Promise.withResolvers<void>();
  slow = line.promise;
  await page.now(() => limits());
  await page.now(() => now.setBudget(45));
  await page.now(() => line.resolve());
  expect(now.budget).toBe(45);
});
