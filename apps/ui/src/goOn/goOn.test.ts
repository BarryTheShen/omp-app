import type { AppClient } from "@omp-app/client";
import type { GoOnArgs, GoOnLook, HarnessInfo, ThreadId } from "@omp-app/contracts";
import { expect, test } from "vitest";
import { harnessOf, noteHarnesses } from "../chat/harness";
import { GoOn, offers, stays } from "./goOn";

const chat = (id: string) => id as ThreadId;
const program = (id: string): HarnessInfo => ({ id, name: id, version: null });
const [OMP, PI] = [program("omp"), program("pi")];
const LOOK: GoOnLook = {
  threads: 3,
  requests: false,
  messages: 1,
  wakeUps: 0,
  working: false,
  jobs: 0,
  toAll: false,
};

/** A server that says what could go along, and answers a press when the test lets it. */
function rig({ look = async () => LOOK, can = true } = {}) {
  const begun: GoOnArgs[] = [];
  const cancelled: string[] = [];
  const waits: string[] = [];
  let answer: { ok: (chat: string) => void; no: (why: string) => void } | undefined;
  let taken = true;
  const port = {
    look,
    begin: (args: GoOnArgs) => {
      begun.push(args);
      return new Promise((resolve, reject) => {
        answer = {
          ok: (id) => resolve({ chat: chat(id) }),
          no: (why) => reject(new Error(why)),
        };
      });
    },
    cancel: async ({ id }: { id: string }) => {
      cancelled.push(id);
      return { cancelled: taken };
    },
  };
  const client = {
    harnesses: [OMP, PI],
    hasCapability: (key: string) => can && key === "host.go-on",
    port: () => port,
    noteEvent: ({ name }: { name: string }) => waits.push(name),
  } as unknown as AppClient;
  const opened: string[] = [];
  const on = new GoOn(client);
  return {
    on,
    begun,
    cancelled,
    opened,
    waits,
    begin: () => on.begin((id) => opened.push(id)),
    ok: (id: string) => answer?.ok(id),
    no: (why: string) => answer?.no(why),
    tooLate: () => {
      taken = false;
    },
  };
}
const soon = () => new Promise((resolve) => setTimeout(resolve, 0));

test("each other program than the chat's own is offered, the same list each time; none by a server from before", () => {
  const { on } = rig();
  noteHarnesses([{ id: "on-pi", harness: "pi" }]);
  expect(on.programs(chat("on-omp"))).toEqual([PI]);
  expect(on.programs(chat("on-pi"))).toEqual([OMP]);
  expect(on.programs(chat("on-omp"))).toBe(on.programs(chat("another")));
  expect(rig({ can: false }).on.programs(chat("on-omp"))).toEqual([]);
});

test("asked, it says what could go along; the new chat opens as soon as it is there, known as the other program's", async () => {
  const at = rig();
  at.on.ask(chat("roof"), "The roof", PI);
  expect(at.on.getSnapshot()).toMatchObject({ title: "The roof", look: null, press: null });
  await soon();
  expect(at.on.getSnapshot()?.look).toEqual(LOOK);
  expect(at.waits).toEqual(["go on: what goes along"]);
  at.on.take("messages", false);
  const going = at.begin();
  // Pressed twice, it is one press.
  void at.begin();
  expect(at.begun).toEqual([
    {
      id: at.on.getSnapshot()?.press,
      chat: "roof",
      harness: "pi",
      threads: true,
      messages: false,
      wakeUps: true,
    },
  ]);
  at.ok("next");
  await going;
  expect(at.opened).toEqual(["next"]);
  expect(harnessOf("next")).toBe("pi");
  expect(at.on.getSnapshot()).toBeNull();
});

test("hidden, it goes on and opens nothing; when it fails it is back with why, to be tried again", async () => {
  const at = rig();
  at.on.ask(chat("on-pi"), "The roof", OMP);
  await soon();
  let going = at.begin();
  expect(at.begun[0]).not.toHaveProperty("harness");
  at.on.hide();
  at.ok("next");
  await going;
  expect(at.opened).toEqual([]);

  at.on.ask(chat("roof"), "The roof", PI);
  await soon();
  going = at.begin();
  at.on.hide();
  expect(at.on.getSnapshot()).toBeNull();
  at.no("The plan is used up.");
  await going;
  expect(at.on.getSnapshot()).toMatchObject({
    problem: "The plan is used up.",
    press: null,
    look: LOOK,
  });
  void at.begin();
  expect(at.on.getSnapshot()?.problem).toBeNull();
  expect(at.begun[2]?.id).not.toBe(at.begun[1]?.id);
});

test("where it cannot come back over another sheet, a failure after it was hidden is only told", async () => {
  const at = rig();
  const told: string[] = [];
  const begin = () =>
    at.on.begin(
      () => undefined,
      (why) => told.push(why) > 0,
    );
  at.on.ask(chat("roof"), "The roof", PI);
  await soon();
  let going = begin();
  at.on.hide();
  at.no("The plan is used up.");
  await going;
  expect(told).toEqual(["The plan is used up."]);
  expect(at.on.getSnapshot()).toBeNull();

  at.on.ask(chat("roof"), "The roof", PI);
  await soon();
  going = begin();
  at.no("The plan is used up.");
  await going;
  expect(told).toHaveLength(1);
  expect(at.on.getSnapshot()?.problem).toBe("The plan is used up.");
});

test("stopped, nothing is said of it; too late, the new chat opens", async () => {
  const at = rig();
  at.on.ask(chat("roof"), "The roof", PI);
  await soon();
  let going = at.begin();
  const press = at.on.getSnapshot()?.press;
  await at.on.stop();
  expect(at.cancelled).toEqual([press]);
  expect(at.on.getSnapshot()).toBeNull();
  at.no("Not gone on.");
  await going;
  expect(at.on.getSnapshot()).toBeNull();

  at.tooLate();
  at.on.ask(chat("roof"), "The roof", PI);
  await soon();
  going = at.begin();
  await at.on.stop();
  expect(at.on.getSnapshot()?.press).not.toBeNull();
  at.ok("next");
  await going;
  expect(at.opened).toEqual(["next"]);
});

test("what the server cannot say is said, and an answer for one that is no longer asked about is dropped", async () => {
  const at = rig({ look: () => Promise.reject(new Error("Wait for this chat's first answer.")) });
  at.on.ask(chat("roof"), "The roof", PI);
  at.on.ask(chat("shed"), "The shed", PI);
  await soon();
  expect(at.on.getSnapshot()).toMatchObject({
    chat: "shed",
    problem: "Wait for this chat's first answer.",
  });
});

test("each thing that could go along has a switch; the feature requests are named with the threads, or alone", () => {
  const labels = (look: Partial<GoOnLook>) =>
    offers({ ...LOOK, ...look }).map(({ label }) => label);
  expect(labels({})).toEqual(["Take its 3 open threads along", "Take the waiting message along"]);
  expect(labels({ threads: 0, messages: 0 })).toEqual([]);
  expect(labels({ requests: true, messages: 0 })).toEqual([
    "Take its 3 open threads and the feature requests along",
  ]);
  expect(offers({ ...LOOK, threads: 0, requests: true, messages: 0 })).toEqual([
    { what: "threads", label: "Take the feature requests along" },
  ]);
  const wakes = { threads: 0, messages: 0, wakeUps: 1 };
  expect(offers({ ...LOOK, ...wakes })).toEqual([
    { what: "wakeUps", label: "Take its wake-up along" },
  ]);
  expect(labels({ ...wakes, wakeUps: 2 })).toEqual(["Take its 2 wake-ups along"]);
});

test("what goes on in the chat, and that it alone may message everyone, is said in a sentence each", () => {
  expect(stays(LOOK)).toEqual([]);
  expect(stays({ ...LOOK, working: true })).toEqual(["What runs there goes on there: its reply."]);
  expect(stays({ ...LOOK, working: true, jobs: 2, toAll: true })).toEqual([
    "What runs there goes on there: its reply and 2 background jobs.",
    "Only that chat may message everyone; you can allow the new one in its menu.",
  ]);
});
