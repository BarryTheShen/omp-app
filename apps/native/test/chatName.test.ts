/** What a chat is called in its top bar (`chatName.ts`), above all one with nothing said in it, opened again by a launch. */
import "./oneReact";
import { afterAll, beforeEach, expect, test } from "bun:test";
import { AppFailure } from "@omp-app/contracts";
import { act, createElement } from "react";
import type { ChatTarget, NativeChat } from "../src/chat";
import { openPage } from "./wholeList";

const { forgetLastSeen, keepLastSeenIn } = await import("../../ui/src/lastSeen");
const { useChatName } = await import("../src/chatName");

const page = openPage();
const device = new Map<string, string>();
const storage = {
  getItem: (key: string) => device.get(key) ?? null,
  setItem: (key: string, value: string) => void device.set(key, value),
  removeItem: (key: string) => void device.delete(key),
};
/** A launch: the app's memory is gone, what the device keeps stays. */
const launch = () => keepLastSeenIn(storage);
beforeEach(() => {
  device.clear();
  launch();
});
afterAll(() => {
  keepLastSeenIn(null);
  forgetLastSeen();
  page.close();
});

/** Each name the bar shows for the chat, from its first picture on: first while it opens, then open. */
async function names(
  threadId: string,
  kind: ChatTarget["kind"],
  readRow: () => Promise<unknown> = () => new Promise(() => {}),
): Promise<string[]> {
  // @ts-expect-error react-dom carries no types here.
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.createElement("div"));
  const chat = { threadId, readRow } as unknown as NativeChat;
  const shown: string[] = [];
  const Bar = ({ open }: { readonly open: boolean }) => {
    const name = useChatName(chat, { kind } as ChatTarget, null, open);
    if (shown.at(-1) !== name) shown.push(name);
    return null;
  };
  await act(async () => root.render(createElement(Bar, { open: false })));
  await act(async () => root.render(createElement(Bar, { open: true })));
  await act(async () => root.unmount());
  return shown;
}
const noFile = () =>
  Promise.reject(new AppFailure({ code: "not_found", message: "No file.", retryable: false }));

test("a new chat the app was closed on is a new chat from the next launch's first picture on", async () => {
  expect(await names("begun", "new")).toEqual(["New chat"]);
  launch();
  expect(await names("begun", "existing", noFile)).toEqual(["New chat"]);
  // Another one, opened by a link, is not known to be one until the server says that it has no file.
  expect(await names("linked", "existing", noFile)).toEqual(["Chat", "New chat"]);
  launch();
  expect(await names("linked", "existing")).toEqual(["New chat"]);
});
