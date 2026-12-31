import type { AppClient } from "@omp-app/client";
import { chatMention, type ThreadId, withChatsNamed } from "@omp-app/contracts";
import { beforeEach, expect, test, vi } from "vitest";

// This device's copies (IndexedDB in a browser): a map, emptied before each test.
const kept = vi.hoisted(() => new Map<string, unknown>());
vi.mock("idb-keyval", () => ({
  createStore: () => ({}),
  get: async (key: string) => kept.get(key),
  set: async (key: string, value: unknown) => void kept.set(key, value),
  del: async (key: string) => void kept.delete(key),
}));

const { backToBox } = await import("./backToBox");
const { ChatDraft } = await import("./drafts");
const { keptBoxes } = await import("./keptBoxes");
const { ChatStore } = await import("./store");

const THREAD = "01a00000-0000-7000-8000-000000000001" as ThreadId;
const image = { type: "image", data: "AAAA", mimeType: "image/png" } as const;

/** A chat whose box was left; the app's copy of its text is out of reach. */
function leftChat() {
  const offline = async (): Promise<never> => {
    throw new Error("offline");
  };
  const port = { get: offline, save: offline, clear: offline };
  const client = { port: () => port } as unknown as AppClient;
  const draft = new ChatDraft(client, THREAD);
  return { store: new ChatStore(), draft, boxNames: [`thread:${THREAD}`] };
}

beforeEach(() => kept.clear());

test("what comes back once its box is gone is kept in front of what the box held, with its pictures", async () => {
  const chat = leftChat();
  chat.draft.change("typed since");
  backToBox(chat, [{ text: "first [Image #1]", images: [image] }, { text: "second" }]);
  expect(chat.draft.shown).toBe("first [Image #1]\n\nsecond\n\ntyped since");
  await vi.waitFor(async () => {
    const box = await keptBoxes().load(chat.boxNames);
    expect(box?.pictures.map((picture) => picture.image)).toEqual([image]);
  });
  chat.draft.dispose();
});

test("a message that names a chat comes back with the name alone, and not twice into a box that holds it", () => {
  const chat = leftChat();
  const text = `ask ${chatMention(THREAD, "Home servers")} what it changed`;
  backToBox(chat, [{ text: withChatsNamed(text) }]);
  backToBox(chat, [{ text: withChatsNamed(text) }]);
  expect(chat.draft.shown).toBe("ask @Home servers what it changed");
  chat.draft.dispose();
});

test("the box shown again by then has it, and the next key pressed there does not write over it", async () => {
  const chat = leftChat();
  let shown = "";
  // The box left puts the message that did not go into the text, as it does while it is there.
  chat.draft.change("typed since");
  const gone = chat.draft.showIn((text) => {
    shown = text;
  });
  backToBox(chat, [{ text: "did not go" }]);
  expect(shown).toBe("did not go\n\ntyped since");
  gone();
  // Messages go to a box that takes them itself, each in front of what it holds.
  const taken: string[] = [];
  chat.store.onSendDropped(({ text }) => taken.push(text));
  backToBox(chat, [{ text: "one" }, { text: "two" }]);
  expect(taken).toEqual(["two", "one"]);
  expect(chat.draft.shown).toBe("did not go\n\ntyped since");
  chat.draft.dispose();
});
