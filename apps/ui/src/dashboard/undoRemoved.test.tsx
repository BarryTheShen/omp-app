// @vitest-environment jsdom
import type { AppClient } from "@omp-app/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { forgetLastSeen } from "../lastSeen";
import { testPage } from "../testPage";
import { UndoLine } from "../UndoLine";
import { closeUndo } from "../undoOffer";
import { RulesSection } from "./DashboardPage";
import { TasksSection } from "./TasksSection";
import { NEW_RULE } from "./usageControl";

vi.mock("../phone", () => ({ usePhone: () => false }));
beforeEach(forgetLastSeen);
afterEach(closeUndo);

/** A server with these methods, which says each call it was sent. */
function server(methods: Readonly<Record<string, (args: never) => unknown>>) {
  const calls: unknown[] = [];
  const port = new Proxy(
    {},
    {
      get: (_, name: string) => async (args: never) => {
        const answer = methods[name]?.(args);
        if (!READS.has(name)) calls.push([name, args]);
        return answer;
      },
    },
  );
  const client = {
    harnesses: [],
    connectionState: "open",
    port: () => port,
    subscribe: () => new Promise(() => undefined),
    onOutage: () => () => undefined,
    onConnectionState: () => () => undefined,
    hasCapability: () => false,
    noteEvent: () => undefined,
  } as unknown as AppClient;
  return { client, calls };
}
const READS = new Set(["list", "read", "usageRuleScopes"]);

const pressIn = (page: HTMLElement, name: string): void => {
  const found = [...page.querySelectorAll("button")].find(
    (each) => (each.getAttribute("aria-label") ?? each.textContent) === name,
  );
  if (found === undefined) throw new Error(`no button ${name}`);
  found.click();
};

it("a removed rule leaves the list at once, and Undo brings it back with its scope", async () => {
  const scope = { id: "night", everyChat: true, provider: "anthropic" };
  const rule = { ...NEW_RULE, id: "night", name: "Nights" };
  const { client, calls } = server({
    usageRuleScopes: () => ({ scopes: [scope] }),
    read: () => ({ state: "unavailable" }),
  });
  const { page, now } = await testPage(
    <>
      <RulesSection
        client={client}
        running={[]}
        rules={{ rules: [{ rule, held: [] }], timeZone: "UTC" }}
        problem={null}
        reload={() => undefined}
      />
      <UndoLine />
    </>,
  );
  await now(() => pressIn(page, "Remove Nights"));
  await now(() => undefined);
  expect(page.querySelector("li")).toBeNull();
  expect(calls).toEqual([["removeUsageRule", { id: "night" }]]);
  await now(() => pressIn(page, "Undo"));
  await now(() => undefined);
  expect(calls.slice(1)).toEqual([
    ["setUsageRule", rule],
    ["setUsageRuleScope", scope],
  ]);
  expect(page.querySelector("li")?.textContent).toContain("Nights");
});

it("a rule the server does not remove stays, without an Undo", async () => {
  const { client } = server({
    usageRuleScopes: () => ({ scopes: [] }),
    read: () => ({ state: "unavailable" }),
    removeUsageRule: () => {
      throw new Error("The disk is full.");
    },
  });
  const rule = { ...NEW_RULE, id: "night", name: "Nights" };
  const { page, now } = await testPage(
    <>
      <RulesSection
        client={client}
        running={[]}
        rules={{ rules: [{ rule, held: [] }], timeZone: "UTC" }}
        problem={null}
        reload={() => undefined}
      />
      <UndoLine />
    </>,
  );
  await now(() => pressIn(page, "Remove Nights"));
  await now(() => undefined);
  expect(page.querySelector("li")?.textContent).toContain("Nights");
  expect(page.querySelector("[role=alert]")?.textContent).toContain("The disk is full.");
  expect(page.textContent).not.toContain("Undo");
});

it("a removed task is put back by Undo", async () => {
  const task = {
    id: "one",
    text: "Read the logs",
    target: { kind: "chat", threadId: "chat" },
    label: "Chat",
    when: { kind: "free" },
    after: null,
    state: "waiting",
    createdAt: 1,
    sentAt: null,
    sentTo: null,
    problem: null,
  };
  const { client, calls } = server({ list: () => ({ tasks: [task] }) });
  const { page, now } = await testPage(
    <>
      <TasksSection client={client} running={[]} />
      <UndoLine />
    </>,
  );
  await now(() => undefined);
  await now(() => pressIn(page, "Remove task"));
  await now(() => undefined);
  await now(() => pressIn(page, "Undo"));
  expect(calls).toEqual([
    ["remove", { id: "one" }],
    ["putBack", { id: "one" }],
  ]);
});
