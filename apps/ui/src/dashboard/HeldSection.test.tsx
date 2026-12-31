// @vitest-environment jsdom
import type { AppClient } from "@omp-app/client";
import type { ThreadId, UsageQueueResult } from "@omp-app/contracts";
import { expect, it } from "vitest";
import { testPage } from "../testPage";
import { HeldSection } from "./DashboardPage";

it("Continue now shows at the press, until the held chats are read again, and says why it failed only while that stands", async () => {
  let answer = Promise.withResolvers<null>();
  const client = {
    port: () => ({ continueHeld: () => answer.promise }),
  } as unknown as AppClient;
  let read = 0;
  const section = (held: UsageQueueResult) => (
    <HeldSection
      client={client}
      running={[]}
      held={held}
      rules={[]}
      problem={null}
      reload={() => {
        read += 1;
      }}
    />
  );
  const held = (): UsageQueueResult => ({
    chats: [
      { id: "one" as ThreadId, hold: { providerId: "anthropic", until: null }, continuesAt: null },
    ],
  });
  const { page, now, draw } = await testPage(section(held()));
  const button = () => page.querySelector("button");
  await now(() => button()?.click());
  expect(button()).toMatchObject({ textContent: "Continuing…", disabled: true });

  await now(() => answer.reject(new Error("The line dropped")));
  expect(button()).toMatchObject({ textContent: "Continue now", disabled: false });
  expect(page.querySelector("[role=alert]")).not.toBeNull();

  answer = Promise.withResolvers<null>();
  await now(() => button()?.click());
  expect(page.querySelector("[role=alert]")).toBeNull();
  await now(() => answer.resolve(null));
  expect(read).toBe(1);
  // Not yet read again: it still goes on.
  expect(button()?.textContent).toBe("Continuing…");
  await draw(section(held()));
  expect(button()?.textContent).toBe("Continue now");
});
