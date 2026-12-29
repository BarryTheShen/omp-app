// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { testPage } from "../testPage";
import type { ChatController } from "./controller";
import { ModelPicker } from "./ModelPicker";

const model = (id: string) => ({ provider: "anthropic", id, name: id });

/** A chat, and whose it is said to be once its open answers. */
function chat(said: string | undefined, id: string) {
  const controller = {
    client: {
      instanceId: "one",
      callsWaiting: 0,
      quietMs: () => 9_000,
      noteEvent: () => undefined,
    },
    modelPreferences: { subscribe: () => () => undefined, getSnapshot: () => NOTHING },
    harness: undefined as string | undefined,
    can: () => true,
    modelMenu: async () => {
      controller.harness = said;
      return { models: [model(id)], recent: [] };
    },
  };
  return controller as unknown as ChatController;
}
const NOTHING = { kind: "loading" };

it("the models of a chat that turns out to be another program's are not kept as omp's", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("matchMedia", () => new EventTarget());
  for (const controller of [chat(undefined, "omps"), chat("pi", "pis")]) {
    const { now } = await testPage(
      <ModelPicker
        controller={controller}
        model={null}
        known
        {...{ role: null, roles: [] }}
        disabled={false}
        open={false}
        onOpenChange={() => undefined}
        onError={() => undefined}
      />,
    );
    await now(() => vi.advanceTimersByTime(3_000));
  }
  const kept = (name: string) =>
    JSON.parse(localStorage.getItem(`omp-app.ui.last.${name}`) ?? "null");
  expect(kept("model-menu")).toMatchObject({ models: [model("omps")] });
  expect(kept("model-menu.pi")).toMatchObject({ models: [model("pis")] });
});
