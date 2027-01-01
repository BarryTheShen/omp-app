/** What the banner at the top tells, and when it goes (`bannerNews.ts`). */
import { afterAll, expect, test } from "bun:test";
import type { RunningChat, ThreadId } from "@omp-app/contracts";
import { act, createElement } from "react";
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

/** The app over its chats: which of them is on screen (null: another page lies over it), and how each of them stands. */
async function app() {
  // @ts-expect-error react-dom carries no types here.
  const { createRoot } = await import("react-dom/client");
  const place = document.createElement("div");
  const root = createRoot(place);
  const App = (at: { readonly onScreen: string | null; readonly running: RunningChat[] }) => {
    const onScreen = at.onScreen as ThreadId | null;
    const { news, tell } = useBannerNews(onScreen);
    useInboxFeed(null, at.running, onScreen, tell);
    return createElement("p", null, news === null ? "" : `${news.chat.title}: ${news.state}`);
  };
  return {
    show: async (onScreen: string | null, running: RunningChat[]) => {
      await act(async () => root.render(createElement(App, { onScreen, running })));
      return place.textContent;
    },
    end: () => act(async () => root.unmount()),
  };
}

test("the banner of a chat goes as that chat comes on screen, and one of another chat stays", async () => {
  const { show, end } = await app();
  const ended = [chat("a", "idle"), chat("b", "working")];
  expect(await show(null, [chat("a", "working"), chat("b", "working")])).toBe("");
  // Its turn ends while a page lies over it: on the way back to it the banner has nothing more to say.
  expect(await show(null, ended)).toBe("Chat a: done");
  expect(await show("a", ended)).toBe("");
  // The other one's stands over the chat on screen, and is gone at that one.
  const asks = [chat("a", "idle"), chat("b", "waiting")];
  expect(await show("a", asks)).toBe("Chat b: waiting");
  expect(await show(null, asks)).toBe("Chat b: waiting");
  expect(await show("b", asks)).toBe("");
  // Seen and left again, it does not come back.
  expect(await show("a", asks)).toBe("");
  await end();
});
