/** What the banner at the top tells, and when it goes (`bannerNews.ts`). */
import { afterAll, expect, test } from "bun:test";
import type { RunningChat, ThreadId } from "@omp-app/contracts";
import { act, createElement } from "react";
import type { Front } from "../src/inboxFeed";
import "./fakeFiles";
import "./fakeReactNative";
import { openPage } from "./wholeList";

const { useBannerNews } = await import("../src/bannerNews");
const { useInboxFeed } = await import("../src/inboxFeed");

const page = openPage();
afterAll(page.close);

const chat = (id: string, state: RunningChat["state"]): RunningChat =>
  ({
    threadId: id,
    folder: "/work",
    title: `Chat ${id}`,
    sessionFile: `/work/${id}.jsonl`,
    state,
  }) as never;

/** The chat looked at (null: another page lies over it), and those beside it or right behind a page of their own. */
const at = (chat: string | null, ...near: string[]): Front => ({
  chat: chat as ThreadId | null,
  near: near as ThreadId[],
});

/** The app over its chats: what is in front, and how each of them stands. */
async function app() {
  // @ts-expect-error react-dom carries no types here.
  const { createRoot } = await import("react-dom/client");
  const place = document.createElement("div");
  const root = createRoot(place);
  const App = ({ front, running }: { readonly front: Front; readonly running: RunningChat[] }) => {
    const { news, tell } = useBannerNews(front);
    useInboxFeed(null, running, front, tell);
    return createElement("p", null, news === null ? "" : `${news.chat.title}: ${news.state}`);
  };
  return {
    show: async (front: Front, running: RunningChat[]) => {
      await act(async () => root.render(createElement(App, { front, running })));
      return place.textContent;
    },
    end: () => act(async () => root.unmount()),
  };
}

test("the banner of a chat goes as that chat comes on screen, and one of another chat stays", async () => {
  const { show, end } = await app();
  const ended = [chat("a", "idle"), chat("b", "working")];
  expect(await show(at(null), [chat("a", "working"), chat("b", "working")])).toBe("");
  // Its turn ends while a page lies over it: on the way back to it the banner has nothing more to say.
  expect(await show(at(null), ended)).toBe("Chat a: done");
  expect(await show(at("a"), ended)).toBe("");
  // The other one's stands over the chat on screen, and is gone at that one.
  const asks = [chat("a", "idle"), chat("b", "waiting")];
  expect(await show(at("a"), asks)).toBe("Chat b: waiting");
  expect(await show(at(null), asks)).toBe("Chat b: waiting");
  expect(await show(at("b"), asks)).toBe("");
  // Seen and left again, it does not come back.
  expect(await show(at("a"), asks)).toBe("");
  // At a page of that chat an ended turn is seen, and a question of it is not.
  const now = (state: RunningChat["state"]) => [chat("a", state), chat("b", "idle")];
  expect(await show(at(null), now("working"))).toBe("");
  expect(await show(at(null), now("idle"))).toBe("Chat a: done");
  expect(await show(at(null, "a"), now("idle"))).toBe("");
  expect(await show(at(null), now("waiting"))).toBe("Chat a: waiting");
  expect(await show(at(null, "a"), now("waiting"))).toBe("Chat a: waiting");
  await end();
});
