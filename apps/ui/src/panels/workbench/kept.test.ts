import type { AppClient } from "@omp-app/client";
import { splitAttached, type WorkDraftKey, withAttached } from "@omp-app/contracts";
import { beforeEach, describe, expect, onTestFinished, test, vi } from "vitest";

const device = vi.hoisted(() => new Map<string, string>());
/** How many steps later the answer comes, with what was there as it was asked for: this device's, and the server's. */
const steps = vi.hoisted(() => ({ here: 0, there: 0 }));
const after = vi.hoisted(() => async (count: number) => {
  for (let step = 0; step < count; step += 1) await Promise.resolve();
});
vi.mock("idb-keyval", async () => ({
  createStore: () => ({}),
  ...(await import("../../chat/fakeKeeper")).fakeKeeper(device),
  get: async (key: string) => {
    const held = device.get(key);
    await after(steps.here);
    return held;
  },
}));

import { ChatDraft } from "../../chat/drafts";
import { changeKept, keepAttachedIn, keepBack, postBack, readKept, renameKept } from "./kept";

/** A server that keeps each box's text. */
function server() {
  const texts = new Map<string, string>();
  const line = { is: Promise.resolve() };
  let count = 0;
  const nameOf = (scope: { readonly key: string }) => scope.key;
  const port = {
    get: async ({ scope }: { scope: { key: string } }) => {
      await line.is;
      const text = texts.get(nameOf(scope));
      return { draft: text === undefined ? null : { text, revision: `r-${text}` } };
    },
    save: async ({ scope, draft }: { scope: { key: string }; draft: { text: string } }) => {
      await after(steps.there);
      texts.set(nameOf(scope), draft.text);
      count += 1;
      return { revision: `r-${draft.text}-${count}` };
    },
    clear: async ({ scope }: { scope: { key: string } }) => {
      texts.delete(nameOf(scope));
      return { revision: null };
    },
  };
  return { client: { port: () => port } as unknown as AppClient, texts, line };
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

describe("a box changed while it is not shown", () => {
  beforeEach(() => device.clear());
  const box = "reply:real4" as const;
  const add = (words: string) => (held: string) => `${held}${words}`;
  const onDevice = () => JSON.parse(device.get(`work:${box}`) ?? "{}") as unknown;

  test("two changes at the same time both stay", async () => {
    const { client, texts } = server();
    await Promise.all([changeKept(client, box, add("one ")), changeKept(client, box, add("two"))]);
    await changeKept(client, box, add(" three"));
    await settle();
    expect(texts.get(box)).toBe("one two three");
    expect(onDevice()).toMatchObject({ text: "one two three", unsent: false });
  });

  test("while the line does not answer, this device has them already", async () => {
    const { client, texts, line } = server();
    const back = Promise.withResolvers<void>();
    line.is = back.promise;
    const changes = [changeKept(client, box, add("one ")), changeKept(client, box, add("two"))];
    await settle();
    expect(onDevice()).toMatchObject({ text: "one two", unsent: true });
    const heard: string[] = [];
    const reading = readKept(client, box, (held) => void heard.push(held));
    await settle();
    expect(heard).toEqual(["one two"]);
    back.resolve();
    await Promise.all([...changes, reading]);
    await settle();
    expect([texts.get(box), heard]).toEqual(["one two", ["one two"]]);
  });

  // An answer is kept on its way out and let go of as soon as it is refused: both within a few milliseconds.
  test.each([
    { here: 0, there: 0 },
    { here: 3, there: 5 },
    { here: 9, there: 20 },
  ])(
    "words kept and let go of again are nowhere, however soon after ($here steps to read here, $there to save there)",
    async (take) => {
      onTestFinished(() => void Object.assign(steps, { here: 0, there: 0 }));
      for (let soon = 0; soon < 90; soon += 1) {
        device.clear();
        Object.assign(steps, take);
        const { client, texts } = server();
        const kept = changeKept(client, box, add("words"));
        await after(soon);
        await changeKept(client, box, () => "");
        await kept;
        await settle();
        expect([soon, texts.get(box), onDevice()]).toMatchObject([soon, undefined, { text: "" }]);
      }
    },
  );

  test("written further on another device, the change is made on that text", async () => {
    const { client, texts } = server();
    await written(client, box, "here");
    texts.set(box, "here and there");
    const heard: string[] = [];
    await readKept(client, box, (held) => void heard.push(held));
    expect(heard).toEqual(["here", "here and there"]);
    texts.set(box, "here, there");
    await changeKept(client, box, add(" and everywhere"));
    await settle();
    expect(texts.get(box)).toBe("here, there and everywhere");
    // Nothing to change writes nothing.
    texts.set(box, "elsewhere");
    await changeKept(client, box, (held) => held);
    await settle();
    expect([texts.get(box), onDevice()]).toMatchObject([
      "elsewhere",
      { text: "elsewhere", unsent: false },
    ]);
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
