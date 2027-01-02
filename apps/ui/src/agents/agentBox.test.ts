import { expect, test, vi } from "vitest";
import { fakeKeeper } from "../chat/fakeKeeper";
import { AgentBoxes, unread } from "./agentBox";

test("a message to an agent leaves the box at Send, goes once, and comes back in front of newer words if it failed", async () => {
  const boxes = new AgentBoxes();
  const sent: string[] = [];
  const answers: { ok(): void; fail(why: Error): void }[] = [];
  const steer = (message: string) => {
    sent.push(message);
    return new Promise<void>((ok, fail) => answers.push({ ok, fail }));
  };
  boxes.change("a", { draft: " look at the tests " });
  const first = boxes.send("a", steer);
  // Pressed again on a slow line: nothing is left to send.
  await boxes.send("a", steer);
  expect(sent).toEqual(["look at the tests"]);
  expect(boxes.of("a")).toMatchObject({ draft: "", going: ["look at the tests"] });
  boxes.change("a", { draft: "and the docs" });
  answers[0]?.fail(new Error("it has ended"));
  await first;
  expect(boxes.of("a")).toEqual({
    draft: "look at the tests\n\nand the docs",
    going: [],
    problem: "Could not send the message. It has ended.",
    taken: [],
  });
  const again = boxes.send("a", steer);
  answers[1]?.ok();
  await again;
  expect(boxes.of("a")).toEqual({ draft: "", going: [], problem: null, taken: [] });
  expect(boxes.of("b").draft).toBe("");
});

test("what one at work was sent waits until its log has it, the same words twice as two, and is gone once it is woken", async () => {
  const boxes = new AgentBoxes();
  const went = () => Promise.resolve();
  const said = (...texts: string[]) =>
    texts.map((content, index) => ({
      type: "message" as const,
      id: `${index}`,
      parentId: null,
      timestamp: "",
      message: { role: "user" as const, content, timestamp: 0 },
    }));
  const send = async (draft: string, log?: ReturnType<typeof said>) => {
    boxes.change("a", { draft });
    await boxes.send("a", went, log);
  };
  const waits = (...log: string[]) => unread(boxes.of("a").taken, said(...log));
  await send("go on", said("the task, go on"));
  await send("go on", said("the task, go on"));
  await send("wrap up", said("the task, go on"));
  expect(waits("the task, go on")).toEqual(["go on", "go on", "wrap up"]);
  expect(waits("the task, go on", "go on")).toEqual(["go on", "wrap up"]);
  expect(waits("the task, go on", "go on", "go on", "wrap up")).toEqual([]);
  await send("once more");
  expect(boxes.of("a").taken).toEqual([]);
});

test("what a box held, and what was on its way, is there again after the app ended", async () => {
  const kept = new Map<string, string>();
  const run = () => new AgentBoxes(() => fakeKeeper(kept));
  const before = run();
  before.change("a", { draft: "look at the tests" });
  void before.send("a", () => new Promise(() => undefined));
  before.change("a", { draft: "and the docs" });
  await Promise.resolve();

  const after = run();
  after.open("a");
  after.change("a", { draft: "now" });
  await vi.waitFor(() =>
    expect(after.of("a").draft).toBe("look at the tests\n\nand the docs\n\nnow"),
  );
  await after.send("a", async () => undefined);
  expect([...kept]).toEqual([]);
  // Shut and opened again in the same run, nothing comes a second time.
  after.open("a");
  await Promise.resolve();
  expect(after.of("a").draft).toBe("");
});
