// @vitest-environment jsdom
import type { AppClient } from "@omp-app/client";
import { expect, it, vi } from "vitest";
import { testPage } from "../../testPage";
import { DashboardWorkbench } from "./DashboardWorkbench";

// The list alone: the thread beside it comes a frame later.
vi.mock("../../dashboard/useStages", () => ({ useStages: () => 1 }));

it("a thread still on its way to the server offers no pin, rename or close yet", async () => {
  const thread = (id: string, title: string) => ({
    id,
    title,
    kind: "task",
    state: "open",
    owner: "chat-a",
    createdAt: 1,
    createdBy: { kind: "person" },
    updatedAt: 1,
    progress: null,
    unanswered: 0,
    links: [],
    last: null,
    entries: 1,
  });
  const list = {
    threads: [thread("thread-there", "There"), thread("sending1", "On its way")],
    mainChat: null,
    chats: [],
  };
  const port = new Proxy(
    {},
    { get: (_, name) => () => (name === "list" ? Promise.resolve(list) : new Promise(() => {})) },
  );
  const client = {
    connectionState: "open",
    harnesses: [],
    port: () => port,
    subscribe: () => new Promise(() => undefined),
    onOutage: () => () => undefined,
    onConnectionState: () => () => undefined,
    hasCapability: () => false,
    noteEvent: () => undefined,
    quietMs: () => 10_000,
    callsWaiting: 0,
  } as unknown as AppClient;
  const { page, now } = await testPage(<DashboardWorkbench client={client} />);
  await now(() => undefined);
  const rows = [...page.querySelectorAll("li button")];
  await now(() => {
    for (const row of rows) row.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
  });
  const names = [...page.querySelectorAll("li button[aria-label]")].map((button) =>
    button.getAttribute("aria-label"),
  );
  expect(page.textContent).toContain("On its way");
  expect(names).toContain("Pin There");
  expect(names.filter((name) => /^(Pin|Rename|Close|Kind of) On its way/.test(name ?? ""))).toEqual(
    [],
  );
  expect(names).toContain("Rename There");
});
