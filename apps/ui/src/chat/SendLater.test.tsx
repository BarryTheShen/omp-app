// @vitest-environment jsdom
import type { AppClient } from "@omp-app/client";
import { expect, it, vi } from "vitest";
import { testPage } from "../testPage";
import { Choices } from "./SendLater";

const client = {
  noteEvent: () => undefined,
  onNewLink: () => () => undefined,
  onOutage: () => () => undefined,
  subscribe: () => new Promise(() => undefined),
  port: () => ({ read: () => new Promise(() => undefined) }),
} as unknown as AppClient;

const named = (page: HTMLElement, text: string) =>
  [...page.querySelectorAll("button")].find((each) => each.textContent?.startsWith(text));

it("queues a message once, however often a choice is pressed while it is on its way", async () => {
  const onSend = vi.fn(() => new Promise<void>(() => undefined));
  const { page, now } = await testPage(
    <Choices
      client={client}
      provider={null}
      phone={false}
      working={false}
      tasks
      resets
      onSend={onSend}
    />,
  );
  await now(() => named(page, "When this chat is idle")?.click());
  await now(() => named(page, "When this chat is idle")?.click());
  expect(onSend.mock.calls).toEqual([[{ kind: "free" }]]);
  expect(named(page, "When this chat is idle")?.textContent).toContain("Sending…");
});

it("says why a message could not be queued, and can be pressed again", async () => {
  const onSend = vi.fn(() => Promise.reject(new Error("The server is not reachable.")));
  const { page, now } = await testPage(
    <Choices client={client} provider={null} phone={false} working tasks resets onSend={onSend} />,
  );
  await now(() => named(page, "After this reply")?.click());
  expect(page.querySelector("[role=alert]")?.textContent).toBe("The server is not reachable.");
  await now(() => named(page, "After this reply")?.click());
  expect(onSend).toHaveBeenCalledTimes(2);
});
