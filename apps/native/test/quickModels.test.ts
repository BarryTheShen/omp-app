/** The favorite and the last used models at the top of the phone's model menu (`quickModels.ts`). */
import { afterAll, expect, test } from "bun:test";
import type { AppClient } from "@omp-app/client";
import { act, createElement, useState } from "react";
import type { ChatModel } from "../../ui/src/chat/store";
import { files } from "./fakeFiles";
import { openPage } from "./wholeList";

const { forgetLoadedModelCache } = await import("../src/modelCache");
const { useQuickModels } = await import("../src/quickModels");

const page = openPage();
afterAll(page.close);

test("a list that comes as the menu draws something else shows: that closed the whole app", async () => {
  files.clear();
  forgetLoadedModelCache();
  // @ts-expect-error react-dom carries no types here.
  const { createRoot } = await import("react-dom/client");
  const silent = new Promise<never>(() => undefined);
  const client = {
    subscribe: () => silent,
    port: () => ({ read: () => silent }),
    onOutage: () => () => undefined,
  } as unknown as AppClient;
  const read = Promise.withResolvers<{ models: readonly ChatModel[]; recent: readonly string[] }>();
  const chat = { client, harness: "omp", modelMenu: () => read.promise };
  let levelsLand = (): void => undefined;
  const Menu = () => {
    const [levels, setLevels] = useState(0);
    levelsLand = () => setLevels(4);
    const sections = useQuickModels(chat, null, true, "https://server.example");
    const names = sections.flatMap(({ models }) => models.map(({ name }) => name));
    return createElement("p", null, `${levels}: ${names.join(", ")}`);
  };
  const place = document.createElement("div");
  const root = createRoot(place);
  await act(async () => root.render(createElement(Menu)));
  expect(place.textContent).toBe("0: ");
  await act(async () => {
    levelsLand();
    read.resolve({
      models: [{ provider: "openai", id: "gpt-6", name: "GPT-6" }],
      recent: ["openai/gpt-6"],
    });
  });
  expect(place.textContent).toBe("4: GPT-6");
  await act(async () => root.unmount());
});
