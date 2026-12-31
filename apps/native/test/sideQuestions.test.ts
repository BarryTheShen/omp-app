import { expect, test } from "bun:test";
import "./fakeReactNative";
import { BtwStore } from "../../ui/src/btw/btw";
import { useOpenQuestion } from "../src/sideQuestions";
import { Part } from "./threads/hooks";

const question = (id: string, status: string) =>
  ({ id, question: id, answer: "", status, createdAt: 1, updatedAt: 1 }) as never;

test("a side question asked while the Questions tab stands open opens there", async () => {
  const btw = new BtwStore(() => undefined);
  const tab = new Part(() => useOpenQuestion(btw, true));
  btw.reveal("one");
  await Bun.sleep(1);
  expect(tab.now.open).toBe("one");
  btw.reveal("two");
  await Bun.sleep(1);
  expect(tab.now.open).toBe("two");
  expect(btw.getSnapshot().wanted).toBe(false);
  tab.leaves();
});

test("an answer that ends while another tab stands over the questions is said in the chat", async () => {
  const said: string[] = [];
  const btw = new BtwStore((text) => said.push(text));
  const tab = new Part(() => useOpenQuestion(btw, true));
  tab.becomes(() => useOpenQuestion(btw, false));
  btw.asked(question("one", "running"));
  btw.put(question("one", "complete"));
  await Bun.sleep(1);
  expect(said).toHaveLength(1);
  tab.leaves();
});
