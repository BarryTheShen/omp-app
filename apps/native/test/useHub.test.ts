import { beforeEach, expect, mock, test } from "bun:test";
import { resolve } from "node:path";
import type { ModelHub } from "@omp-app/contracts/chat-host";
import { ChatStore } from "../../ui/src/chat/store";
import { files } from "./fakeFiles";
import "./fakeReactNative";
import { Part } from "./threads/hooks";

mock.module(resolve(import.meta.dir, "../src/connection.ts"), () => ({
  serverOrigin: () => "https://server.example",
}));
const { useHub } = await import("../src/settings/models/useHub");
const { setFocusedChat } = await import("../src/focusedChat");
const { forgetLoadedModelCache } = await import("../src/modelCache");

const hubWith = (modelId: string) =>
  ({ roles: [{ role: "smol", model: { provider: "openai", modelId } }] }) as unknown as ModelHub;

beforeEach(() => {
  files.clear();
  forgetLoadedModelCache();
});

test("a role changed on its page has its new model in the list of roles under it", async () => {
  let now = hubWith("gpt-6");
  const chat = {
    client: { onOutage: () => () => undefined },
    store: new ChatStore(),
    modelHub: async () => now,
  };
  setFocusedChat(chat as never);
  const list = new Part(useHub);
  const role = new Part(useHub);
  await Bun.sleep(1);
  expect(list.now.hub).toEqual(hubWith("gpt-6"));
  await role.now.change(async () => {
    now = hubWith("gpt-6-mini");
    return "smol uses gpt-6-mini";
  });
  await Bun.sleep(1);
  expect(list.now.hub).toEqual(hubWith("gpt-6-mini"));
  setFocusedChat(null, chat as never);
  list.leaves();
  role.leaves();
});
