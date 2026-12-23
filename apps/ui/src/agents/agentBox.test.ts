import { expect, test } from "vitest";
import { AgentBoxes } from "./agentBox";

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
    problem: "Not sent: it has ended",
  });
  const again = boxes.send("a", steer);
  answers[1]?.ok();
  await again;
  expect(boxes.of("a")).toEqual({ draft: "", going: [], problem: null });
  expect(boxes.of("b").draft).toBe("");
});
