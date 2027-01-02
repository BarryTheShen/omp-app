import { expect, test } from "vitest";
import { ChatStore } from "../chat/store";
import { pickModel } from "./pickModel";

const MODEL = { provider: "openai", id: "gpt", name: "GPT" };

test("a model the chat refuses is said in the chat", async () => {
  const store = new ChatStore();
  await pickModel(
    { store, setModel: () => Promise.reject(new Error("No API key for openai.")) },
    MODEL,
  );
  expect(store.getSnapshot().toast).toMatchObject({
    text: "Could not switch the model. No API key for openai.",
    tone: "error",
  });
});
