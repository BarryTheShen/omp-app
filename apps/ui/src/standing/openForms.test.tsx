// @vitest-environment jsdom
import type { AppClient } from "@omp-app/client";
import { AgentWake, ThreadId, WakeUp } from "@omp-app/contracts";
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { testPage, typeInto } from "../testPage";
import { WakeUps } from "../wakeUps/WakeUps";
import { scout } from "./testAgent";
import { Wakes } from "./Wakes";

// The window that says whether it is a phone is not here.
vi.mock("../phone", () => ({ usePhone: () => false }));
beforeEach(() => {
  Element.prototype.scrollIntoView = () => undefined;
});

/** Saves the first one's form, begins to write in the second one's, and hears then that the first is saved. */
async function goOnWhileSaved(drawn: ReactNode, answer: () => void): Promise<string | undefined> {
  const { page, now } = await testPage(drawn);
  const change = () =>
    now(() => page.querySelector<HTMLElement>("button[aria-label^='Change']")?.click());
  const text = () => page.querySelector("textarea");
  await change();
  await now(() => page.querySelector<HTMLElement>("button[type=submit]")?.click());
  // The first one's own button is gone with its form.
  await change();
  await now(() => {
    const field = text();
    if (field !== null) typeInto(field, "Second, being written");
  });
  await now(answer);
  await now(() => undefined);
  return text()?.value;
}

const DAILY = { days: [1], at: "09:00", zone: "UTC", text: "Look around", on: true };

it("the form of what wakes an agent stays open as the one saved before it is answered", async () => {
  const { promise, resolve } = Promise.withResolvers<void>();
  const wakes = ["w1", "w2"].map((id) => AgentWake.parse({ ...DAILY, id, kind: "time" }));
  const list = <Wakes agent={{ ...scout, wakes }} problems={{}} change={() => promise} />;
  expect(await goOnWhileSaved(list, resolve)).toBe("Second, being written");
});

it("the form of a chat's wake-up stays open as the one saved before it is answered", async () => {
  const { promise, resolve } = Promise.withResolvers<null>();
  const client = { port: () => ({ set: () => promise }) } as unknown as AppClient;
  const chat = ThreadId.parse("chat-1");
  const its = ["pull1", "pull2"].map((id) =>
    WakeUp.parse({
      ...DAILY,
      id,
      chat,
      title: null,
      by: "user",
      next: null,
      last: null,
      waits: false,
      problem: null,
    }),
  );
  const list = <WakeUps client={client} chat={chat} its={its} />;
  expect(await goOnWhileSaved(list, () => resolve(null))).toBe("Second, being written");
});

it("the form of what wakes an agent keeps its words while another one's is open", async () => {
  const wakes = ["w3", "w4"].map((id) => AgentWake.parse({ ...DAILY, id, kind: "time" }));
  const { page, now } = await testPage(
    <Wakes agent={{ ...scout, wakes }} problems={{}} change={async () => undefined} />,
  );
  const change = () =>
    now(() => page.querySelector<HTMLElement>("button[aria-label^='Change']")?.click());
  const text = () => page.querySelector("textarea");
  await change();
  await now(() => {
    const field = text();
    if (field !== null) typeInto(field, "Half written");
  });
  // Only the one whose form is not open has the button.
  await change();
  expect(text()?.value).toBe("Look around");
  await change();
  expect(text()?.value).toBe("Half written");
});
