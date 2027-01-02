import { describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AppFailure,
  type FolderPath,
  type QueuedTask,
  splitAppNotice,
  type ThreadId,
  withAppNotice,
} from "@omp-app/contracts";
import { removeTree } from "../../modules/A1/fs/remove-tree";
import type { ProcessTimer } from "../../process/omp-process";
import {
  TASK_RESET_GRACE_MS,
  TASKS_TICK_MS,
  type TaskDelivery,
  TaskQueue,
  type TaskQueueDeps,
  tasksFile,
} from "./tasks";

const A = "chat-a" as ThreadId;
const B = "chat-b" as ThreadId;
const FOLDER = "/work/project" as FolderPath;
const MIN = 60_000;

/** A clock and timers the test moves by hand. */
class FakeTimer implements ProcessTimer {
  now = 1_790_000_000_000;
  #next = 1;
  readonly timers = new Map<number, { at: number; handler: () => void }>();
  setTimeout(handler: () => void, delayMs: number): unknown {
    const id = this.#next++;
    this.timers.set(id, { at: this.now + delayMs, handler });
    return id;
  }
  clearTimeout(handle: unknown): void {
    this.timers.delete(handle as number);
  }
  async advance(ms: number): Promise<void> {
    const end = this.now + ms;
    for (;;) {
      const due = [...this.timers]
        .filter(([, timer]) => timer.at <= end)
        .sort((a, b) => a[1].at - b[1].at)[0];
      if (due === undefined) break;
      this.timers.delete(due[0]);
      this.now = due[1].at;
      due[1].handler();
      await settle();
    }
    this.now = end;
  }
}

/**
 * Lets what a timer's handler started run. `setImmediate`, not `setTimeout(0)`: Windows and macOS hold a zero timeout for
 * a millisecond or more, and hours of timers each settled five times passed the test's 5 s.
 */
async function settle(): Promise<void> {
  for (let round = 0; round < 5; round += 1) await new Promise((resolve) => setImmediate(resolve));
}

/** A queue whose chats answer from `answers` (sent when none is given), recording each message sent, in order. */
function setup(more: Partial<TaskQueueDeps> = {}) {
  const timer = new FakeTimer();
  const sent: string[] = [];
  const answers = new Map<string, TaskDelivery["outcome"][]>();
  let ids = 0;
  let changes = 0;
  const queue = new TaskQueue({
    now: () => timer.now,
    timer,
    load: async () => [],
    save: async () => undefined,
    deliver: async (target, text, steer) => {
      const key = target.kind === "chat" ? target.threadId : `new:${target.folder}`;
      const outcome = answers.get(key)?.shift() ?? "sent";
      if (outcome === "gone") return { outcome, problem: "This chat is no longer on the server." };
      if (outcome === "shut") return { outcome, problem: "Its omp did not start." };
      if (outcome === "newer") return { outcome, problem: "This chat needs a newer version." };
      if (outcome !== "sent") return { outcome };
      sent.push(`${key}: ${text}${steer ? " (steered)" : ""}`);
      return {
        outcome,
        threadId: (target.kind === "chat" ? target.threadId : "new-chat") as ThreadId,
      };
    },
    resetOf: async () => timer.now + 60 * MIN,
    changed: () => {
      changes += 1;
    },
    newId: () => `task-${++ids}`,
    ...more,
  });
  return { timer, sent, answers, queue, changes: () => changes };
}

const toChat = (threadId: ThreadId) => ({ kind: "chat" as const, threadId });
const free = { kind: "free" as const };

describe("the task queue (#14)", () => {
  test("tasks go in order, one per chat at a time: a chat's next task waits until the turn the last one started ends", async () => {
    const { sent, queue } = setup();
    await queue.add({ text: "first for A", target: toChat(A), when: free });
    await queue.add({ text: "second for A", target: toChat(A), when: free });
    await queue.add({ text: "for B", target: toChat(B), when: free });
    await settle();
    expect(sent).toEqual(["chat-a: first for A", "chat-b: for B"]);
    expect(queue.list().map((task) => task.state)).toEqual(["waiting", "sent", "sent"]);

    queue.onTurnEnd(A);
    await settle();
    expect(sent).toEqual(["chat-a: first for A", "chat-b: for B", "chat-a: second for A"]);
  });

  test("a task changed while it is on its way is not told changed when it went as it was before, nor sent twice", async () => {
    const deliveries = [
      Promise.withResolvers<TaskDelivery>(),
      Promise.withResolvers<TaskDelivery>(),
    ];
    const texts: string[] = [];
    const { queue, timer } = setup({
      deliver: (_target, text) => {
        const delivery = deliveries[texts.length];
        texts.push(text);
        return delivery?.promise ?? Promise.resolve({ outcome: "sent", threadId: A });
      },
    });
    const { id } = await queue.add({ text: "as it was", target: toChat(A), when: free });
    await settle();
    const changed = queue.update({ id, text: "better", when: { kind: "reset" } });
    deliveries[0]?.resolve({ outcome: "sent", threadId: A });
    await expect(changed).rejects.toThrow("This task was already sent.");
    expect(queue.list()).toMatchObject([{ text: "as it was", state: "sent" }]);
    queue.onTurnEnd(A);
    await timer.advance(2 * 60 * MIN);
    expect(texts).toEqual(["as it was"]);

    // Its chat was busy after all: it waits on, as it was changed.
    const other = await queue.add({ text: "as it was", target: toChat(B), when: free });
    await settle();
    const taken = queue.update({ id: other.id, text: "better" });
    deliveries[1]?.resolve({ outcome: "busy" });
    await taken;
    await settle();
    expect(texts).toEqual(["as it was", "as it was", "better"]);
  });

  test("a notice goes into a working chat as soon as it can take one, steered in, past the chat's waiting task", async () => {
    const { timer, sent, answers, queue } = setup();
    const notice = withAppNotice("thread", "The person wrote in a thread.");
    await queue.add({ text: "first for A", target: toChat(A), when: free });
    await queue.add({ text: "second for A", target: toChat(A), when: free });
    // The chat compacts when the notice first comes: it waits a look, then goes during the turn the first task started.
    answers.set(A, ["busy"]);
    await queue.add({ text: notice, target: toChat(A), when: free });
    await settle();
    await timer.advance(TASKS_TICK_MS);
    expect(sent).toEqual(["chat-a: first for A", `chat-a: ${notice} (steered)`]);
    // The plain task still waits for the turn to end.
    queue.onTurnEnd(A);
    await settle();
    expect(sent.at(-1)).toBe("chat-a: second for A");
  });

  test("a task that names another chat goes as a message sent now does: the name alone, which chat it is after it", async () => {
    const { sent, queue } = setup();
    await queue.add({
      text: "ask @[Home servers](omp-chat:01a2a1c6-9d81-74e2-a0b2-286c66ddb2b0)",
      target: toChat(A),
      when: free,
    });
    await settle();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toStartWith(`${A}: ask @Home servers\n\n<mentions source="omp-app">`);
    expect(sent[0]).toContain("omp-chat:01a2a1c6-9d81-74e2-a0b2-286c66ddb2b0");
  });

  test("a busy, paused or held chat keeps its task waiting, and it goes at a later look once the chat is free", async () => {
    const { timer, sent, answers, queue } = setup();
    answers.set(A, ["busy", "held", "paused"]);
    await queue.add({ text: "when free", target: toChat(A), when: free });
    await settle();
    expect(sent).toEqual([]);
    await timer.advance(2 * TASKS_TICK_MS);
    expect(sent).toEqual([]);
    await timer.advance(TASKS_TICK_MS);
    expect(sent).toEqual(["chat-a: when free"]);
  });

  test("a chat that cannot be opened is tried again, after longer each time, and its task fails after an hour", async () => {
    const { timer, sent, answers, queue } = setup();
    answers.set(A, ["shut", "shut", "shut"]);
    await queue.add({ text: "for A", target: toChat(A), when: free });
    await queue.add({ text: "for B", target: toChat(B), when: free });
    await settle();
    expect(sent).toEqual(["chat-b: for B"]);
    await timer.advance(MIN / 2);
    expect(answers.get(A)).toHaveLength(1);
    // Not at the next look: a minute after the second try.
    await timer.advance(MIN / 2);
    expect(answers.get(A)).toHaveLength(1);
    await timer.advance(MIN / 2);
    expect(answers.get(A)).toHaveLength(0);
    await timer.advance(2 * MIN);
    expect(sent).toEqual(["chat-b: for B", "chat-a: for A"]);

    answers.set(
      A,
      Array.from({ length: 50 }, () => "shut" as const),
    );
    queue.onTurnEnd(A);
    await queue.add({ text: "never", target: toChat(A), when: free });
    await timer.advance(90 * MIN);
    expect(queue.list().find((task) => task.text === "never")).toMatchObject({
      state: "failed",
      problem: "Its omp did not start.",
    });
    // An omp is started for each try: few in that hour.
    expect(50 - (answers.get(A)?.length ?? 0)).toBeLessThan(11);
  });

  test("a wake-up waits for its chat for as long as it takes, and says once why it has not come", async () => {
    const { timer, sent, answers, queue } = setup();
    const notice = withAppNotice("wake-up", "This chat's wake-up.");
    const problems: string[] = [];
    answers.set(
      A,
      Array.from({ length: 12 }, () => "shut" as const),
    );
    await queue.tell(A, notice, { onFailed: (problem) => problems.push(problem) });
    await timer.advance(50 * MIN);
    expect(problems).toEqual([]);
    await timer.advance(70 * MIN);
    expect(problems).toEqual(["Its omp did not start."]);
    expect(queue.hasWaitingFor(A)).toBe(true);
    await timer.advance(120 * MIN);
    expect(sent).toEqual([`chat-a: ${notice} (steered)`]);
    expect(problems).toHaveLength(1);
  });

  test("what waits for a chat that only a newer version of the app can run waits for days, says so, and is sent by a server that can", async () => {
    let kept: readonly QueuedTask[] = [];
    const save = async (tasks: readonly QueuedTask[]) => {
      kept = tasks;
    };
    const { timer, sent, answers, queue } = setup({ save });
    answers.set(A, ["newer"]);
    const notice = withAppNotice("thread", "An answer.");
    await queue.add({ text: "one", target: toChat(A), when: free });
    await queue.add({ text: "two", target: toChat(A), when: free });
    await queue.add({ text: "for B", target: toChat(B), when: free });
    await queue.tell(A, notice);
    await timer.advance(3 * 24 * 60 * MIN);
    // Asked once: every answer after the first would be "sent".
    expect(sent).toEqual(["chat-b: for B"]);
    const waiting = queue.list().filter((task) => task.state === "waiting");
    expect(waiting.map(({ text, problem }) => [text, problem])).toEqual([
      ["one", "This chat needs a newer version."],
      ["two", "This chat needs a newer version."],
      [notice, "This chat needs a newer version."],
    ]);
    await queue.saved();
    // The next server may be one that can: nothing of it is on disk.
    expect(kept.every((task) => task.problem === null)).toBe(true);

    const newer = setup({ load: async () => kept });
    await newer.queue.restore();
    await settle();
    expect(newer.sent).toEqual(["chat-a: one", `chat-a: ${notice} (steered)`]);
    newer.queue.onTurnEnd(A);
    await settle();
    expect(newer.sent.at(-1)).toBe("chat-a: two");
  });

  test("a chat that stands still holds up no other", async () => {
    const stuck = Promise.withResolvers<TaskDelivery>();
    const went: string[] = [];
    const { timer, queue } = setup({
      deliver: (target, text) => {
        if (target.kind === "chat" && target.threadId === A) return stuck.promise;
        went.push(text);
        return Promise.resolve({ outcome: "sent", threadId: B });
      },
    });
    await queue.add({ text: "for A", target: toChat(A), when: free });
    await queue.add({ text: "for B", target: toChat(B), when: free });
    await settle();
    expect(went).toEqual(["for B"]);
    queue.onTurnEnd(B);
    await queue.add({ text: "B again", target: toChat(B), when: free });
    await timer.advance(TASKS_TICK_MS);
    expect(went).toEqual(["for B", "B again"]);
    stuck.resolve({ outcome: "sent", threadId: A });
    await settle();
    expect(queue.list().every((task) => task.state === "sent")).toBe(true);
  });

  test("a notice is on disk before it is sent, goes with its images, in order, and leaves the list once sent", async () => {
    const saved: (readonly QueuedTask[])[] = [];
    const got: string[] = [];
    const opens = Promise.withResolvers<void>();
    const { queue } = setup({
      save: async (tasks) => void saved.push(tasks),
      deliver: async (_target, text, _steer, images) => {
        await opens.promise;
        got.push(`${splitAppNotice(text)?.text} with ${images.length}`);
        return { outcome: "sent", threadId: A };
      },
    });
    const image = { type: "image", data: "AA==", mimeType: "image/png" } as const;
    // It answers at once, though the chat has to be started first.
    await queue.tell(A, withAppNotice("thread", "one"), { images: [image] });
    await queue.tell(A, withAppNotice("thread", "x".repeat(25_000)));
    expect(saved.at(-1)?.map((task) => task.state)).toEqual(["waiting", "waiting"]);
    // As long as a page's list may hold.
    expect(queue.list().map((task) => task.text.length <= 20_000)).toEqual([true, true]);
    opens.resolve();
    await settle();
    expect(got).toEqual(["one with 1", `${"x".repeat(25_000)} with 0`]);
    expect(queue.list()).toEqual([]);
  });

  test("a notice whose chat is gone says so to who sent it", async () => {
    const { answers, queue } = setup();
    answers.set(A, ["gone"]);
    const failed: string[] = [];
    await queue.tell(A, withAppNotice("thread", "one"), {
      onFailed: (why) => void failed.push(why),
    });
    await settle();
    expect(failed).toEqual(["This chat is no longer on the server."]);
  });

  test("a task waits for its time, one for the reset waits for it and a minute, and Send now lets one go at once", async () => {
    const { timer, sent, queue } = setup();
    const start = timer.now;
    await queue.add({
      text: "at ten past",
      target: toChat(A),
      when: { kind: "at", at: start + 10 * MIN },
    });
    await queue.add({ text: "after the reset", target: toChat(B), when: { kind: "reset" } });
    expect(queue.list().find((task) => task.text === "after the reset")?.after).toBe(
      start + 60 * MIN,
    );
    await timer.advance(10 * MIN - 1);
    expect(sent).toEqual([]);
    await timer.advance(1);
    expect(sent).toEqual(["chat-a: at ten past"]);
    await timer.advance(50 * MIN + TASK_RESET_GRACE_MS - 1 - 10 * MIN + 10 * MIN);
    expect(sent).toEqual(["chat-a: at ten past"]);
    await timer.advance(1);
    expect(sent).toEqual(["chat-a: at ten past", "chat-b: after the reset"]);

    await queue.add({
      text: "tomorrow",
      target: toChat(B),
      when: { kind: "at", at: start + 24 * 60 * MIN },
    });
    queue.onTurnEnd(B);
    const later = queue.list().find((task) => task.text === "tomorrow");
    queue.sendNow({ id: later?.id ?? "" });
    await settle();
    expect(sent.at(-1)).toBe("chat-b: tomorrow");
  });

  test("a reset with no reading, or for a new chat, is refused in words", async () => {
    const { queue } = setup({ resetOf: async () => null });
    await expect(
      queue.add({ text: "later", target: toChat(A), when: { kind: "reset" } }),
    ).rejects.toThrow("There is no usage data for this chat's provider yet");
    await expect(
      queue.add({
        text: "later",
        target: { kind: "new", folder: FOLDER },
        when: { kind: "reset" },
      }),
    ).rejects.toBeInstanceOf(AppFailure);
    expect(queue.list()).toEqual([]);
  });

  test("a chat that is to do nothing more gets none of the notices that waited for it; a task of the person's stays", async () => {
    let held = true;
    const sent: string[] = [];
    const { timer, queue } = setup({
      deliver: async (target, text) => {
        if (held || target.kind !== "chat") return { outcome: "held" };
        sent.push(`${target.threadId}: ${splitAppNotice(text)?.text ?? text}`);
        return { outcome: "sent", threadId: target.threadId };
      },
    });
    await queue.tell(A, withAppNotice("thread", "one"));
    await queue.tell(A, withAppNotice("thread", "two"));
    await queue.add({ text: "later for A", target: toChat(A), when: free });
    await queue.tell(B, withAppNotice("thread", "for B"));
    await settle();
    queue.withdraw(A);
    held = false;
    await timer.advance(TASKS_TICK_MS);
    expect(sent.sort()).toEqual(["chat-a: later for A", "chat-b: for B"]);
  });

  test("hasWaitingFor says whether a task still waits to go into the chat, not once it was sent or for another chat", async () => {
    let busy = true;
    const { timer, queue } = setup({
      deliver: async (target) =>
        busy
          ? { outcome: "busy" }
          : {
              outcome: "sent",
              threadId: target.kind === "chat" ? target.threadId : ("new-chat" as ThreadId),
            },
    });
    await queue.add({ text: "later for A", target: toChat(A), when: free });
    await queue.add({
      text: "for a new chat",
      target: { kind: "new", folder: FOLDER },
      when: free,
    });
    await settle();
    expect(queue.hasWaitingFor(A)).toBe(true);
    expect(queue.hasWaitingFor(B)).toBe(false);
    // Sent at a later look: nothing waits for the chat any more.
    busy = false;
    await timer.advance(TASKS_TICK_MS);
    expect(queue.hasWaitingFor(A)).toBe(false);
  });

  test("a task for a chat that is gone fails with the reason; a new chat's task goes to the chat it made", async () => {
    const { sent, answers, queue } = setup();
    answers.set(A, ["gone"]);
    await queue.add({ text: "lost", target: toChat(A), when: free });
    await queue.add({ text: "start", target: { kind: "new", folder: FOLDER }, when: free });
    await settle();
    expect(sent).toEqual(["new:/work/project: start"]);
    const byText = (text: string) => queue.list().find((task) => task.text === text);
    expect(byText("start")).toMatchObject({ state: "sent", sentTo: "new-chat" });
    expect(byText("lost")).toMatchObject({
      state: "failed",
      problem: "This chat is no longer on the server.",
    });
  });

  test("a message whose chat took it as the server ended is sent by the next one under the same id, which the chat takes once", async () => {
    const dir = await mkdtemp(join(tmpdir(), "omp-app-tasks-"));
    try {
      const file = tasksFile(join(dir, "tasks.json"));
      const ids: string[] = [];
      const taken = Promise.withResolvers<TaskDelivery>();
      const { queue } = setup({
        ...file,
        deliver: (_target, _text, _steer, _images, sendId) => {
          ids.push(sendId);
          return taken.promise;
        },
      });
      await queue.add({ text: "once", target: toChat(A), when: free });
      queue.close();
      taken.resolve({ outcome: "sent", threadId: A });
      await settle();
      await queue.saved();

      const next = setup({
        ...file,
        deliver: async (_target, _text, _steer, _images, sendId) => {
          ids.push(sendId);
          return { outcome: "sent", threadId: A };
        },
      });
      await next.queue.restore();
      await settle();
      expect(ids).toEqual(["task:task-1", "task:task-1"]);
    } finally {
      await removeTree(dir);
    }
  });

  test("a notice goes with its age, and a task does not: the person may have typed the same words since", async () => {
    const ages: (number | undefined)[] = [];
    const { queue, timer } = setup({
      deliver: async (_target, _text, _steer, _images, _sendId, since) => {
        ages.push(since);
        return { outcome: "sent", threadId: A };
      },
    });
    await queue.tell(A, withAppNotice("wake-up", "Look."));
    await settle();
    await queue.add({ text: "go on", target: toChat(A), when: free });
    await settle();
    expect(ages).toEqual([timer.now, undefined]);
  });

  test("a notice told under an id of its own goes under it, and told again takes the place of the one before", async () => {
    const ids: string[] = [];
    const { queue } = setup({
      deliver: async (_target, _text, _steer, _images, sendId) => {
        ids.push(sendId);
        return { outcome: "gone", problem: "This chat is no longer on the server." };
      },
    });
    const notice = withAppNotice("wake-up", "Look.");
    await queue.tell(A, notice, { id: "wake-up-a1-9" });
    await settle();
    await queue.tell(A, notice, { id: "wake-up-a1-9" });
    await settle();
    expect(ids).toEqual(["task:wake-up-a1-9", "task:wake-up-a1-9"]);
    expect(queue.list()).toHaveLength(1);
  });

  test("what waits for one chat goes over to another; one on its way to the first just then is not said in both", async () => {
    const { promise: taken, resolve: take } = Promise.withResolvers<void>();
    const heard: string[] = [];
    const { queue, timer } = setup({
      deliver: async (target, text) => {
        const chat = target.kind === "chat" ? target.threadId : A;
        if (chat === A && text === "later") return { outcome: "busy" };
        if (chat === A) await taken;
        heard.push(`${chat}: ${text}`);
        return { outcome: "sent", threadId: chat };
      },
    });
    await queue.add({ text: "on its way", target: toChat(A), when: free });
    await settle();
    const over = queue.goOver(A, B, () => true);
    await settle();
    take();
    await over;
    await settle();
    expect(heard).toEqual(["chat-a: on its way"]);

    queue.onTurnEnd(A);
    await queue.add({ text: "later", target: toChat(A), when: free });
    await settle();
    await queue.goOver(A, B, () => true);
    await settle();
    await timer.advance(TASKS_TICK_MS);
    expect(heard).toEqual(["chat-a: on its way", "chat-b: later"]);
  });

  test("a removed task is put back at its place, with its images; one that went out meanwhile comes back as sent", async () => {
    const delivery = Promise.withResolvers<TaskDelivery>();
    const told: string[] = [];
    const { queue } = setup({
      deliver: async (_target, text, _steer, images) => {
        told.push(`${text}, ${images.length}`);
        return text === "going" ? delivery.promise : { outcome: "busy" };
      },
    });
    const at = { kind: "at" as const, at: 1_800_000_000_000 };
    for (const text of ["one", "two", "three"])
      await queue.add(
        { text, target: toChat(A), when: at },
        { images: [{ type: "image", data: "", mimeType: "image/png" }] },
      );
    queue.remove({ id: "task-2" });
    queue.remove({ id: "task-3" });
    queue.putBack({ id: "task-3" });
    queue.putBack({ id: "task-2" });
    // Told twice, as after a lost link: it stands there once.
    queue.putBack({ id: "task-2" });
    expect(queue.list().map(({ text }) => text)).toEqual(["one", "two", "three"]);
    queue.move({ id: "task-2", before: "task-1" });
    queue.sendNow({ id: "task-2" });
    await settle();
    expect(new Set(told)).toEqual(new Set(["two, 1"]));

    const { id } = await queue.add({ text: "going", target: toChat(B), when: free });
    await settle();
    queue.remove({ id });
    delivery.resolve({ outcome: "sent", threadId: B });
    await settle();
    queue.putBack({ id });
    queue.onTurnEnd(B);
    await settle();
    expect(queue.list().at(-1)).toMatchObject({ text: "going", state: "sent" });
    expect(told.filter((each) => each.startsWith("going"))).toHaveLength(1);
    expect(() => queue.putBack({ id: "task-9" })).toThrow("This task can no longer be restored.");
  });

  test("a moved task goes before the one it was put before, and the waiting tasks outlive a restart", async () => {
    const dir = await mkdtemp(join(tmpdir(), "omp-app-tasks-"));
    try {
      const file = tasksFile(join(dir, "tasks.json"));
      const { answers, queue } = setup(file);
      answers.set(A, ["busy", "busy", "busy", "busy"]);
      await queue.add({ text: "one", target: toChat(A), when: free });
      await queue.add({ text: "two", target: toChat(A), when: free });
      queue.move({ id: "task-2", before: "task-1" });
      expect(queue.list().map((task) => task.text)).toEqual(["two", "one"]);
      await queue.saved();

      const again = setup(file);
      await again.queue.restore();
      await settle();
      // The kept order holds: "two" is the first of A's, so it goes first.
      expect(again.sent).toEqual(["chat-a: two"]);
      expect(again.queue.list().map((task: QueuedTask) => [task.text, task.state])).toEqual([
        ["one", "waiting"],
        ["two", "sent"],
      ]);
    } finally {
      await removeTree(dir);
    }
  });
});
