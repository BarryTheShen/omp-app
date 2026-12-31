/**
 * What the message box shows of a chat's kept text, and what it writes back, with the real `ChatDraft` over a server
 * and phone files of the test's own.
 */
import { beforeEach, expect, test } from "bun:test";
import type { AppClient } from "@omp-app/client";
import type { ThreadId } from "@omp-app/contracts";
import { ChatDraft, keepDraftsIn } from "../../ui/src/chat/drafts";
import { fakeKeeper } from "../../ui/src/chat/fakeKeeper";
import { BoxDraft } from "../src/boxDraft";

const CHAT = "01a00000-0000-7000-8000-000000000001" as ThreadId;
const phone = new Map<string, string>();

beforeEach(() => {
  phone.clear();
  keepDraftsIn(fakeKeeper(phone));
});

/** The server's copy of the chat's draft; `answer` lets the reads of it through. */
function server(text: string) {
  const state = { text, revision: 1 };
  let answer: () => void = () => undefined;
  const answered = new Promise<void>((resolve) => {
    answer = resolve;
  });
  const draft = () =>
    state.text === "" ? null : { text: state.text, revision: `r${state.revision}` };
  const port = {
    get: async () => {
      await answered;
      return { draft: draft() };
    },
    save: async (args: { draft: { text: string }; expectedRevision: string | null }) => {
      if (args.expectedRevision !== (draft()?.revision ?? null)) throw new Error("changed");
      state.text = args.draft.text;
      state.revision++;
      return { revision: `r${state.revision}` };
    },
    clear: async () => {
      state.text = "";
      return { cleared: true, revision: null };
    },
  };
  const client = {
    port: () => port,
    subscribe: async () => ({ onEvent: () => () => undefined, unsubscribe: async () => undefined }),
    onOutage: () => () => undefined,
  } as unknown as AppClient;
  return { client, state, answer: () => answer() };
}

/** The box of the chat's screen, begun with the text the app remembers of it. */
function openBox(client: AppClient, remembered: string) {
  const box = { text: remembered };
  const draft = new ChatDraft(client, CHAT);
  const kept = new BoxDraft(
    draft,
    {
      text: () => box.text,
      take: (next) => {
        box.text = next;
      },
    },
    remembered,
  );
  return {
    box,
    type: (text: string) => {
      box.text = text;
      kept.changed(text);
    },
    /** Another chat is opened: what waits is written at once. */
    leave: () => {
      kept.stop();
      draft.dispose();
    },
  };
}

const soon = () => new Promise((resolve) => setTimeout(resolve, 5));
const kept = (text: string, unsent: boolean) => JSON.stringify({ v: 2, text, unsent });

test("back in a chat whose text was sent on another device, the box is empty and the server's copy stays empty", async () => {
  phone.set(CHAT, kept("finish this", false));
  const there = server("");
  const screen = openBox(there.client, "finish this");
  there.answer();
  await soon();
  expect(screen.box.text).toBe("");
  screen.leave();
  await soon();
  expect(there.state.text).toBe("");
});

test("back in a chat whose text was written on elsewhere, the longer text shows and is not written over", async () => {
  phone.set(CHAT, kept("finish this", false));
  const there = server("finish this and that");
  const screen = openBox(there.client, "finish this");
  there.answer();
  await soon();
  expect(screen.box.text).toBe("finish this and that");
  screen.leave();
  await soon();
  expect(there.state.text).toBe("finish this and that");
});

test("a text the server never got wins over its older copy", async () => {
  phone.set(CHAT, kept("typed without a line", true));
  const there = server("typed");
  const screen = openBox(there.client, "typed without a line");
  there.answer();
  await soon();
  expect(screen.box.text).toBe("typed without a line");
  screen.leave();
  await soon();
  expect(there.state.text).toBe("typed without a line");
});

test("words typed on before the server answered stay, and are on the phone at once", async () => {
  phone.set(CHAT, kept("finish this", false));
  const there = server("");
  const screen = openBox(there.client, "finish this");
  screen.type("finish this now");
  await soon();
  expect(phone.get(CHAT)).toBe(kept("finish this now", true));
  there.answer();
  await soon();
  expect(screen.box.text).toBe("finish this now");
  screen.leave();
  await soon();
  expect(there.state.text).toBe("finish this now");
});

test("words typed before the server ever answers are kept when he goes to another chat, or the app ends", async () => {
  const there = server("");
  const screen = openBox(there.client, "");
  await soon();
  screen.type("buy milk");
  await soon();
  // The app may end here.
  const relaunched = server("");
  relaunched.answer();
  expect(await new ChatDraft(relaunched.client, CHAT).load()).toBe("buy milk");
  screen.leave();
  const again = openBox(there.client, "");
  await soon();
  expect(again.box.text).toBe("buy milk");
});

test("a letter typed before the server answers and taken out again hides nothing of what the server holds", async () => {
  const there = server("written on the desktop");
  const screen = openBox(there.client, "");
  await soon();
  screen.type("x");
  screen.type("");
  await soon();
  there.answer();
  await soon();
  expect(screen.box.text).toBe("written on the desktop");
  screen.leave();
  await soon();
  expect(there.state.text).toBe("written on the desktop");
});

test("a box that begins empty shows the phone's copy at once, and the server's in its place", async () => {
  phone.set(CHAT, kept("finish this", false));
  const there = server("finish this and that");
  const screen = openBox(there.client, "");
  await soon();
  expect(screen.box.text).toBe("finish this");
  there.answer();
  await soon();
  expect(screen.box.text).toBe("finish this and that");
  screen.leave();
});
