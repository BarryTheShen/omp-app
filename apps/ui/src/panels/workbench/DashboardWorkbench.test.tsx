// @vitest-environment jsdom
import type { AppClient } from "@omp-app/client";
import { beforeEach, expect, it, vi } from "vitest";
import { forgetLastSeen } from "../../lastSeen";
import { testPage } from "../../testPage";
import { DashboardWorkbench } from "./DashboardWorkbench";

// The list alone: the thread beside it comes a frame later.
vi.mock("../../dashboard/useStages", () => ({ useStages: () => 1 }));

// The list of the page before is kept.
beforeEach(forgetLastSeen);

const thread = (id: string, title: string, state: "open" | "closed" = "open") => ({
  id,
  title,
  kind: "task",
  state,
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

/** A server that answers only for the list of threads, by what it is asked with. */
const serverWith = (listFor: (args: { readonly closed?: string }) => object): AppClient => {
  const port = new Proxy(
    {},
    {
      get: (_, name) => (args: object) =>
        name === "list" ? Promise.resolve(listFor(args)) : new Promise(() => {}),
    },
  );
  return {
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
};

it("a thread still on its way to the server offers no pin, rename or close yet", async () => {
  const client = serverWith(() => ({
    threads: [thread("thread-there", "There"), thread("sending1", "Sending")],
    mainChat: null,
    chats: [],
  }));
  const { page, now } = await testPage(<DashboardWorkbench client={client} />);
  await now(() => undefined);
  const rows = [...page.querySelectorAll("li button")];
  await now(() => {
    for (const row of rows) row.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
  });
  const names = [...page.querySelectorAll("li button[aria-label]")].map((button) =>
    button.getAttribute("aria-label"),
  );
  expect(page.textContent).toContain("Sending");
  expect(names).toContain("Pin There");
  expect(names.filter((name) => /^(Pin|Rename|Close|Kind of) On its way/.test(name ?? ""))).toEqual(
    [],
  );
  expect(names).toContain("Rename There");
});

it("the closed threads are read for the Closed tab, and counted before", async () => {
  const asked: (string | undefined)[] = [];
  const open = thread("thread-open", "Open one");
  const client = serverWith(({ closed }) => {
    asked.push(closed);
    return closed === "recent"
      ? {
          threads: [open],
          mainChat: null,
          chats: [],
          left: [{ owner: "chat-a", ids: ["thread-old1", "thread-old2"] }],
        }
      : {
          threads: [
            open,
            thread("thread-old1", "Old one", "closed"),
            thread("thread-old2", "Old two", "closed"),
          ],
          mainChat: null,
          chats: [],
        };
  });
  const { page, now } = await testPage(<DashboardWorkbench client={client} />);
  await now(() => undefined);
  const tab = () =>
    [...page.querySelectorAll<HTMLElement>('[role="tab"]')].find((one) =>
      one.textContent?.startsWith("Closed"),
    );
  expect([asked, tab()?.textContent]).toEqual([["recent"], "Closed 2"]);
  await now(() => tab()?.click());
  await now(() => undefined);
  expect(asked).toEqual(["recent", undefined]);
  expect([page.textContent?.includes("Old two"), tab()?.textContent]).toEqual([true, "Closed 2"]);
});
