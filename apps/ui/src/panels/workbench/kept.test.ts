import type { AppClient } from "@omp-app/client";
import { splitAttached, type WorkDraftKey, withAttached } from "@omp-app/contracts";
import { beforeEach, describe, expect, test, vi } from "vitest";

const device = vi.hoisted(() => new Map<string, string>());
vi.mock("idb-keyval", () => ({
  createStore: () => ({}),
  get: async (key: string) => device.get(key),
  set: async (key: string, text: string) => void device.set(key, text),
  del: async (key: string) => void device.delete(key),
}));

import { ChatDraft } from "../../chat/drafts";
import { keepAttachedIn, keepBack, postBack, renameKept } from "./kept";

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

describe("a message of an earlier run that does not go", () => {
  beforeEach(() => device.clear());
  const box = "reply:real3" as const;
  const text = withAttached("[Image #1] and this", [{ name: "a.pdf", size: "2 KB" }]);
  const images = [{ data: "AAAA", mimeType: "image/png" as const }];

  test("goes back in front of what its box holds, its files still named in it", async () => {
    const { client, texts } = server();
    await written(client, box, "more words");
    await postBack(client, { box, text, images });
    await settle();
    expect(texts.get(box)).toBe(`${text}\n\nmore words`);
  });

  test("with its pictures and files where the app keeps them, the markers typed since behind its own", async () => {
    const { client, texts } = server();
    const giveBack = vi.fn((post: { readonly text: string }) => splitAttached(post.text).text);
    keepAttachedIn({ rename: () => undefined, giveBack });
    await written(client, box, "[Image #1] typed since");
    await postBack(client, { box, text, images });
    await settle();
    expect(giveBack).toHaveBeenCalledWith({ box, text, images });
    expect(texts.get(box)).toBe("[Image #1] and this\n\n[Image #2] typed since");
  });
});
