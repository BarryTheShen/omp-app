import { expect, test } from "vitest";
import { asItCan } from "./serverCan";

test("a server that went back to an older release is asked once more, with the words it knows", async () => {
  let known: { harnesses?: true } = { harnesses: true };
  const asked: object[] = [];
  const answer = await asItCan(
    () => known,
    async (words) => {
      asked.push(words);
      if (words.harnesses === undefined) return "the list";
      // Its welcome came meanwhile: it names no harness.
      known = {};
      throw new Error("Unrecognized key: harnesses");
    },
  );
  expect([answer, asked]).toEqual(["the list", [{ harnesses: true }, {}]]);
});

test("a refusal of words the server knows is a refusal, and is not asked again", async () => {
  let asked = 0;
  const refused = asItCan(
    () => ({ harnesses: true }),
    async () => {
      asked += 1;
      throw new Error("No such chat");
    },
  );
  await expect(refused).rejects.toThrow("No such chat");
  expect(asked).toBe(1);
});
