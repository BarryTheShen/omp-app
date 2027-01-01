/** The phone's Agent access: a chat's request and its access to read, with Deny and End access (`AccessTab.tsx`). */
import { afterAll, expect, test } from "bun:test";
import type { AppClient } from "@omp-app/client";
import { act, createElement } from "react";
import "./fakeFiles";
import "./fakeReactNative";
import { openPage } from "./wholeList";

const { AccessTab } = await import("../src/AccessTab");

const page = openPage();
afterAll(page.close);

const LAPTOP = "aaaaaaaa-0000-4000-8000-000000000001";
const soon = (minutes: number) => new Date(Date.now() + minutes * 60_000 - 1_000).toISOString();

const work = {
  asks: [
    {
      id: "ask-1",
      machineId: LAPTOP,
      threadId: "t-2",
      chat: "Other work",
      minutes: 60,
      folders: [{ path: "~/projects/omp", write: true }],
      sudoMinutes: 30,
      why: "Find out why it stops.",
      askedAt: "2027-01-01T10:00:00.000Z",
    },
  ],
  jobs: [
    {
      machineId: LAPTOP,
      threadId: "t-1",
      chat: "Scrolling",
      until: soon(42),
      sudoUntil: null,
      folders: [{ path: "/home/person/app", at: "/home/agent/app", write: false }],
    },
  ],
};
const run = (threadId: string | null, seq: number, command: string) => ({
  threadId,
  verified: true,
  record: {
    machineId: LAPTOP,
    seq,
    command,
    startedAt: "2027-01-01T10:00:00.000Z",
    endedAt: null,
    exitCode: null,
    sudo: false,
  },
});

/** The tab over a server that knows jobs or is from before them; what it calls is kept. */
async function tab(knowsJobs: boolean) {
  const calls: [string, unknown][] = [];
  const answers: Record<string, unknown> = {
    list: {
      machines: [
        {
          id: LAPTOP,
          alias: "laptop",
          enrolledAt: "2027-01-01T10:00:00.000Z",
          lastSeenAt: null,
          state: { on: true, until: soon(50), sessions: 1, sudoUntil: null },
          reviewPending: false,
          reach: [],
        },
      ],
    },
    work,
    history: { activity: [run("t-1", 1, "sysprof-cli"), run(null, 2, "uptime")] },
    deny: { ...work, asks: [] },
    endJob: { sent: true },
  };
  const client = {
    hasCapability: () => knowsJobs,
    onNewLink: () => () => undefined,
    onOutage: () => () => undefined,
    subscribe: async () => ({ onEvent: () => () => undefined, unsubscribe: async () => undefined }),
    port: () =>
      new Proxy(
        {},
        {
          get: (_target, method: string) => async (args: unknown) => {
            calls.push([method, args]);
            return answers[method];
          },
        },
      ),
  } as unknown as AppClient;
  // @ts-expect-error react-dom carries no types here.
  const { createRoot } = await import("react-dom/client");
  const place = document.createElement("div");
  const root = createRoot(place);
  const opened: string[] = [];
  await act(async () =>
    root.render(createElement(AccessTab, { client, onOpenChat: (id) => void opened.push(id) })),
  );
  const buttons = (): string[] =>
    [...place.querySelectorAll("button")].map((each) => each.getAttribute("aria-label") ?? "");
  return {
    place,
    calls,
    opened,
    buttons,
    press: (label: string) =>
      act(async () =>
        [...place.querySelectorAll("button")]
          .find((each) => each.getAttribute("aria-label") === label)
          ?.dispatchEvent(new window.MouseEvent("click", { bubbles: true })),
      ),
    end: () => act(async () => root.unmount()),
  };
}

test("a request is shown to read and can be denied; an access shows what runs and can be ended; nothing is allowed", async () => {
  const { place, calls, opened, buttons, press, end } = await tab(true);
  document.body.append(place);
  const text = place.textContent ?? "";
  expect(text).toContain("On, 50 min left");
  expect(text).toContain("Read and change ~/projects/omp");
  expect(text).toContain("Administrator rights (sudo) for 30 min");
  expect(text).toContain("To allow this request, open the app on laptop.");
  expect(text).toContain("Commands, 42 min left · ~/app (read only)");
  expect(text).toContain("Now sysprof-cli");
  // A run of no chat is in the history alone.
  expect(text).not.toContain("uptime");
  expect(buttons().filter((each) => /allow|extend/i.test(each))).toEqual([]);
  await press("Open “Scrolling”");
  expect(opened).toEqual(["t-1"]);
  await press("End the access of “Scrolling”");
  expect(calls).toContainEqual(["endJob", { machineId: LAPTOP, threadId: "t-1" }]);
  await press("Deny “Other work”");
  expect(calls).toContainEqual(["deny", { id: "ask-1" }]);
  expect(place.textContent).not.toContain("Other work");
  await press("History of laptop");
  expect(place.textContent).toContain("uptime");
  place.remove();
  await end();
});

test("a server from before jobs is not asked for them", async () => {
  const { place, calls, end } = await tab(false);
  expect(calls.map(([method]) => method)).toEqual(["list"]);
  expect(place.textContent).toContain("laptop");
  await end();
});
