import type { AppClient } from "@omp-app/client";
import type { WorkDraftKey } from "@omp-app/contracts";
import { beforeEach, describe, expect, test, vi } from "vitest";

const device = vi.hoisted(() => new Map<string, string>());
vi.mock("idb-keyval", () => ({
  createStore: () => ({}),
  get: async (key: string) => device.get(key),
  set: async (key: string, text: string) => void device.set(key, text),
  del: async (key: string) => void device.delete(key),
}));

import { ChatDraft } from "../../chat/drafts";
import { keepBack, renameKept } from "./kept";

/** A server that keeps each box's text. */
function server() {
  const texts = new Map<string, string>();
  let count = 0;
  const nameOf = (scope: { readonly key: string }) => scope.key;
  const port = {
    get: async ({ scope }: { scope: { key: string } }) => {
      const text = texts.get(nameOf(scope));
      return { draft: text === undefined ? null : { text, revision: `r-${text}` } };
    },
    save: async ({ scope, draft }: { scope: { key: string }; draft: { text: string } }) => {
      texts.set(nameOf(scope), draft.text);
      count += 1;
      return { revision: `r-${draft.text}-${count}` };
    },
    clear: async ({ scope }: { scope: { key: string } }) => {
      texts.delete(nameOf(scope));
      return { revision: null };
    },
  };
  return { client: { port: () => port } as unknown as AppClient, texts };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
const written = async (client: AppClient, key: WorkDraftKey, text: string) => {
  const box = ChatDraft.forWork(client, key);
  await box.load();
  box.change(text);
  box.dispose();
  await settle();
};

describe("a reply begun in a thread that is still on its way", () => {
  beforeEach(() => device.clear());

  test("is in the thread's reply box once the thread has its own id, and not under the old one", async () => {
    const { client, texts } = server();
    await written(client, "reply:sending1", "and one more thing");
    await renameKept(client, "reply:sending1", "reply:real1");
    await settle();
    expect([...texts]).toEqual([["reply:real1", "and one more thing"]]);
    expect(await ChatDraft.forWork(client, "reply:real1").load()).toBe("and one more thing");
  });

  test("a thread with nothing begun in it writes nothing", async () => {
    const { client, texts } = server();
    await renameKept(client, "reply:sending2", "reply:real2");
    await keepBack(client, "reply:real2", "came back");
    await settle();
    expect([...texts]).toEqual([["reply:real2", "came back"]]);
  });
});
