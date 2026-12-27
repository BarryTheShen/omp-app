import { expect, test } from "bun:test";
import { ompStandIn } from "../test-fixtures/harnesses";
import { Harnesses } from "./harness";

test("a chat's harness goes by its name, or by where its file lies; one left unnamed is omp's", () => {
  const { omp } = ompStandIn({ root: "/home/me/.omp/agent/sessions" });
  const echo = { ...omp, id: "echo", root: "/home/me/app/chats/echo/sessions" };
  const harnesses = new Harnesses(omp, [echo]);

  expect(harnesses.named(undefined)).toBe(omp);
  expect(harnesses.named("echo")).toBe(echo);
  expect(harnesses.named("gone")).toBeUndefined();

  const ofEcho = `${echo.root}/-work/a.jsonl`;
  expect([harnesses.of(ofEcho), harnesses.idOf(ofEcho)]).toEqual([echo, "echo"]);
  // A folder beside it whose name goes on where its own ends is not its root.
  for (const file of [`${omp.root}/-work/a.jsonl`, `${echo.root}-old/-work/a.jsonl`])
    expect([harnesses.of(file), harnesses.idOf(file)]).toEqual([omp, undefined]);
});
