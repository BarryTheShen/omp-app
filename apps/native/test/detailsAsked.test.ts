import { expect, test } from "bun:test";
import { askDetails, onDetailsAsked } from "../src/detailsAsked";

test("a chat's details open on what was asked of them, at once or as the chat comes up, and once", () => {
  const took: string[] = [];
  const follow = (chat: string) =>
    onDetailsAsked(chat as never, (tab) => took.push(`${chat} ${tab}`));
  const stop = follow("a");
  askDetails("a" as never, "agents");
  askDetails("b" as never, "agents");
  expect(took).toEqual(["a agents"]);
  stop();
  const stops = [follow("a"), follow("b")];
  expect(took).toEqual(["a agents", "b agents"]);
  askDetails("b" as never, null);
  expect(took.at(-1)).toBe("b null");
  for (const each of stops) each();
});
