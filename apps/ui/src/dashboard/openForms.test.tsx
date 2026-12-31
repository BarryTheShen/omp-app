// @vitest-environment jsdom
import type { AppClient } from "@omp-app/client";
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { forgetLastSeen } from "../lastSeen";
import { testPage, typeInto } from "../testPage";
import { RulesSection } from "./DashboardPage";
import { TasksSection } from "./TasksSection";
import { TodoSection } from "./TodoSection";
import { NEW_RULE } from "./usageControl";

// The window that says whether it is a phone is not here.
vi.mock("../phone", () => ({ usePhone: () => false }));
beforeEach(forgetLastSeen);

/** A server on a far line: `slow` is answered when the test says so, all else at once. */
function farServer(answers: Readonly<Record<string, unknown>>, slow: string) {
  const { promise, resolve } = Promise.withResolvers<null>();
  const method = (_: object, name: string) => async () => (name === slow ? promise : answers[name]);
  const port = new Proxy({}, { get: method });
  const client = {
    connectionState: "open",
    port: () => port,
    subscribe: () => new Promise(() => undefined),
    onOutage: () => () => undefined,
    onConnectionState: () => () => undefined,
    hasCapability: () => false,
    noteEvent: () => undefined,
  } as unknown as AppClient;
  return { client, answered: () => resolve(null) };
}

/**
 * Saves the first one's form, begins to write in the second one's, and hears then that the first is saved: what stands in
 * the open form.
 */
async function goOnWhileSaved(drawn: ReactNode, answered: () => void): Promise<string | undefined> {
  const { page, now } = await testPage(drawn);
  await now(() => undefined);
  const press = (name: RegExp) =>
    now(() => {
      const found = [...page.querySelectorAll("button")].find((each) =>
        name.test(each.getAttribute("aria-label") ?? each.textContent),
      );
      if (found === undefined) throw new Error(`no button ${name}`);
      found.click();
    });
  const field = () =>
    page.querySelector<HTMLInputElement | HTMLTextAreaElement>(
      "form[aria-label^='Edit'] [maxlength]",
    );
  const write = (words: string) =>
    now(() => {
      const open = field();
      if (open === null) throw new Error("no form");
      typeInto(open, words);
    });
  await press(/^Edit/);
  await write("First, changed");
  await press(/^Save/);
  // A task being edited has no such button.
  await press(/^Edit (two|task)$/);
  await write("Second, being written");
  await now(answered);
  await now(() => undefined);
  return field()?.value;
}

it("a task's form stays open, with its words, as the one saved before it is answered", async () => {
  const task = (id: string) => ({
    id,
    text: id,
    target: { kind: "chat", threadId: "chat" },
    label: "Chat",
    when: { kind: "free" },
    after: null,
    state: "waiting",
    createdAt: 1,
    sentAt: null,
    sentTo: null,
    problem: null,
  });
  const { client, answered } = farServer({ list: { tasks: [task("one"), task("two")] } }, "update");
  const section = <TasksSection client={client} running={[]} />;
  expect(await goOnWhileSaved(section, answered)).toBe("Second, being written");
});

it("a to-do's editor stays open, with its words, as the one saved before it is answered", async () => {
  const item = (id: string) => ({
    id,
    title: id,
    notes: "",
    state: "open",
    list: "To do",
    due: null,
    chat: null,
    createdAt: 1,
    updatedAt: 1,
    doneAt: null,
    createdBy: { kind: "person" },
    updatedBy: { kind: "person" },
  });
  const { client, answered } = farServer(
    {
      list: { items: [item("one"), item("two")], lists: ["To do"], revision: 1 },
      history: { changes: [] },
      mirror: { address: null, target: null, tokenSaved: false, lastWrite: null },
    },
    "update",
  );
  expect(await goOnWhileSaved(<TodoSection client={client} />, answered)).toBe(
    "Second, being written",
  );
});

it("a rule's editor stays open, with its words, as the one saved before it is answered", async () => {
  const { client, answered } = farServer(
    { usageRuleScopes: { scopes: [] }, read: { state: "unavailable" } },
    "setUsageRuleScope",
  );
  const rules = ["one", "two"].map((id) => ({ rule: { id, ...NEW_RULE, name: id }, held: [] }));
  const section = (
    <RulesSection
      client={client}
      running={[]}
      rules={{ rules, timeZone: "UTC" }}
      problem={null}
      reload={() => undefined}
    />
  );
  expect(await goOnWhileSaved(section, answered)).toBe("Second, being written");
});
