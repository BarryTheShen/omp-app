import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { ThreadId, type WorkThreadAuthor } from "@omp-app/contracts";
import { removeTree } from "../modules/A1/fs/remove-tree";
import { nextBriefingAt, writeBriefing } from "./briefing";
import { PutAway } from "./put-away";
import { QuestionTypes } from "./question-types";
import { WorkThreadStore } from "./store";

const DATA = join(import.meta.dir, "../../../../.data");
const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => removeTree(root)));
});

const CHAT: WorkThreadAuthor = {
  kind: "chat",
  threadId: ThreadId.parse("chat-1"),
  title: "omp-app",
};
const OWNER = ThreadId.parse("chat-1");
const titleOf = async (threadId: ThreadId): Promise<string | null> =>
  threadId === OWNER ? "omp-app" : null;
/** A moment in the server's own time. */
const at = (day: number, hour: number, minute = 0): number =>
  new Date(2026, 10, day, hour, minute).getTime();

describe("the daily briefing", () => {
  test("is written once a day in tiers: a focus line, what needs you, what is in progress, then what went quiet", async () => {
    await Bun.write(join(DATA, ".keep"), "");
    const root = await mkdtemp(join(DATA, "briefing-"));
    roots.push(root);
    const clock = { now: at(20, 10) };
    const store = await WorkThreadStore.open(root, { now: () => clock.now });
    const old = await store.open(
      { title: "Old work", kind: "task", text: "done long ago", owner: null },
      CHAT,
    );
    await store.post(old.id, { type: "state", state: "closed" }, CHAT);
    clock.now = at(26, 15);
    const relay = await store.open(
      { title: "Browser relay", kind: "feature", text: "drive the browser", owner: OWNER },
      CHAT,
    );
    await store.post(
      relay.id,
      { type: "update", text: "M3 done", progress: { done: 3, total: 4 } },
      CHAT,
    );
    // A minute later, so the briefing's order (newest activity first) never falls to the threads' random ids.
    clock.now = at(26, 15, 1);
    const voice = await store.open(
      { title: "Voice mode", kind: "feature", text: "plan", owner: null },
      CHAT,
    );
    await store.post(
      voice.id,
      {
        type: "question",
        questions: [{ id: "go", question: "Approve?", options: [], multi: false }],
      },
      CHAT,
    );

    clock.now = at(27, 9);
    const written = await writeBriefing(store, clock.now, titleOf);
    expect(written?.at).toBe(clock.now);
    expect(written?.text).toBe(
      [
        "**Friday, November 27:** 1 question for you · 1 in progress · 0 done since yesterday · 0 quiet.",
        ["**Needs you**", `- [Voice mode](omp-thread:${voice.id}) — Approve?`].join("\n"),
        ["**In progress**", `- [Browser relay](omp-thread:${relay.id}) · omp-app · 3/4`].join("\n"),
      ].join("\n\n"),
    );

    // Kept for the dashboard, also after a restart, and no thread holds it.
    expect(store.list().filter((thread) => thread.kind === "briefing")).toHaveLength(0);
    const reopened = await WorkThreadStore.open(root, { now: () => clock.now });
    expect(reopened.briefing()).toEqual(written);

    // A restart later the same day writes nothing more; the next morning writes the next one.
    clock.now = at(27, 18);
    expect(await writeBriefing(reopened, clock.now, titleOf)).toBeNull();
    clock.now = at(28, 9, 1);
    const next = await writeBriefing(reopened, clock.now, titleOf);
    // A day later the relay has not moved: it is only counted as quiet; Voice mode still waits on you.
    expect(next?.text).toContain(
      "**Quiet:** 1 open thread with no change for over a day, in Workbench.",
    );
    expect(next?.text).toContain(`- [Voice mode](omp-thread:${voice.id}) — Approve?`);
    expect(next?.text).not.toContain("Browser relay");
    expect(reopened.briefing()).toEqual(next);
  });

  test("lists five of a tier and counts the rest, names a step bar's next step, and keeps a title's brackets as text", async () => {
    await Bun.write(join(DATA, ".keep"), "");
    const root = await mkdtemp(join(DATA, "briefing-"));
    roots.push(root);
    const clock = { now: at(26, 12) };
    const store = await WorkThreadStore.open(root, { now: () => clock.now });
    const closed = [];
    for (const n of [1, 2, 3, 4, 5, 6, 7]) {
      const thread = await store.open(
        { title: `Fix [${n}]`, kind: "bug", text: "fixed", owner: null },
        CHAT,
      );
      await store.post(thread.id, { type: "state", state: "closed" }, CHAT);
      closed.push(thread);
    }
    const steps = await store.open(
      { title: "Native app", kind: "feature", text: "plan", owner: OWNER },
      CHAT,
    );
    await store.post(
      steps.id,
      {
        type: "update",
        text: "spike",
        progress: { done: 1, total: 3, steps: ["Pick", "Spike", "Ship"] },
      },
      CHAT,
    );

    const written = await writeBriefing(store, at(27, 9), titleOf);
    expect(written?.text).toContain("7 done since yesterday");
    const doneLine = written?.text.split("**Done since yesterday**\n")[1]?.split("\n")[0] ?? "";
    expect(doneLine.split(" · ")).toHaveLength(6);
    expect(doneLine).toEndWith("and 2 more");
    expect(doneLine).toMatch(/^\[Fix &#91;\d&#93;\]\(omp-thread:/);
    expect(written?.text).toContain(`- [Native app](omp-thread:${steps.id}) · omp-app · 1/3 Spike`);
  });

  test("names the threads whose questions were set aside in a line of their own, not under what needs you", async () => {
    await Bun.write(join(DATA, ".keep"), "");
    const root = await mkdtemp(join(DATA, "briefing-"));
    roots.push(root);
    const store = await WorkThreadStore.open(root, { now: () => at(20, 12) });
    const asks = async (title: string) => {
      const thread = await store.open({ title, kind: "task", text: "plan", owner: OWNER }, CHAT);
      const questions = [{ id: "go", question: "Approve?", options: [], multi: false }];
      await store.post(thread.id, { type: "question", questions }, CHAT);
      return thread.id;
    };
    const old = await asks("Old plan");
    const wanted = await asks("New plan");
    const written = await writeBriefing(store, at(27, 9), titleOf, async () => new Set([old]));
    const [needs = "", aside = ""] = written?.text.split("**Set aside:**") ?? [];
    expect(needs).toContain("1 question for you");
    expect(needs).toContain(`[New plan](omp-thread:${wanted})`);
    expect(needs).not.toContain("Old plan");
    expect(aside).toStartWith(" 1 question with nothing new");
    expect(aside).toContain(`[Old plan](omp-thread:${old})`);
  });

  test("leaves out the questions the person put away until later", async () => {
    await Bun.write(join(DATA, ".keep"), "");
    const root = await mkdtemp(join(DATA, "briefing-"));
    roots.push(root);
    const store = await WorkThreadStore.open(root, { now: () => at(26, 12) });
    const away = await PutAway.open(store, () => at(27, 9));
    const asks = async (title: string) => {
      const thread = await store.open({ title, kind: "task", text: "plan", owner: OWNER }, CHAT);
      const questions = ["Now", "Later"].map((header) => ({
        id: header,
        header,
        question: `${header}?`,
        options: [],
        multi: false,
      }));
      await store.post(thread.id, { type: "question", questions }, CHAT);
      return thread.id;
    };
    const both = await asks("Both put away");
    for (const question of ["Now", "Later"]) await away.set(both, "e2", question, at(29, 9));
    await away.set(await asks("One put away"), "e2", "Later", at(29, 9));
    const written = await writeBriefing(store, at(27, 9), titleOf, undefined, away);
    away.close();
    expect(written?.text).toContain("1 question for you · 1 in progress");
    const needs = written?.text.split("**In progress**")[0] ?? "";
    expect(needs).toMatch(/One put away.* — Now$/m);
    expect(needs).not.toContain("Both put away");
  });

  test("what the person has to do themselves is counted and listed apart from the questions", async () => {
    await Bun.write(join(DATA, ".keep"), "");
    const root = await mkdtemp(join(DATA, "briefing-"));
    roots.push(root);
    const store = await WorkThreadStore.open(root, { now: () => at(26, 12) });
    const types = await QuestionTypes.open(store);
    const thread = await store.open(
      { title: "Voice", kind: "task", text: "plan", owner: OWNER },
      CHAT,
    );
    const questions = ["Which", "Try it"].map((header) => ({
      id: header,
      header,
      question: `${header}?`,
      options: [],
      multi: false,
    }));
    await store.post(thread.id, { type: "question", questions }, CHAT);
    await types.said(thread.id, "e2", new Map([["Try it", "do"]]));
    const written = await writeBriefing(store, at(27, 9), titleOf, undefined, undefined, types);
    types.close();
    expect(written?.text).toContain("1 question for you · 1 thing to do yourself · ");
    expect(written?.text).toMatch(
      /\*\*Needs you\*\*\n- .* — Which\n\n\*\*To do yourself\*\*\n- .* — Try it/,
    );
  });

  test("comes at the next 09:00 of the server's own time", () => {
    expect(nextBriefingAt(at(27, 8, 59))).toBe(at(27, 9));
    expect(nextBriefingAt(at(27, 9))).toBe(at(28, 9));
    expect(nextBriefingAt(at(27, 23))).toBe(at(28, 9));
  });
});
