// @vitest-environment jsdom
import type { AppClient } from "@omp-app/client";
import type { FolderPath } from "@omp-app/contracts";
import { useEffect } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { testPage } from "../testPage";
import { LiteShell } from "./LiteShell";

const now = vi.hoisted(() => ({ known: true, times: 0 }));
vi.mock("../chat/newChatsOn", () => ({
  newChatsOn: () => ({ runs: () => undefined }),
  useNewChatsOn: () => ({ known: now.known }),
}));
vi.mock("../place/useOpenedChat", () => ({
  useOpenedChat: () => {
    useEffect(() => {
      now.times += 1;
    }, []);
    return null;
  },
}));
vi.mock("../ConnectionBanner", () => ({ ConnectionBanner: () => null }));
vi.mock("../sidebar/useChatList", () => ({ useChatList: () => ({ starting: [], sessions: [] }) }));
vi.mock("../folders/useFolder", () => ({ useFolder: () => ({ folder: "/garden" }) }));
vi.mock("../linkCheck", () => ({ watchLink: () => undefined }));
vi.mock("../linkRescue", () => ({ watchStuckLink: () => undefined }));
vi.mock("../look/sync", () => ({ followAppLook: () => undefined }));
vi.mock("../chat/deliverUnsentChats", () => ({ deliverUnsentChats: () => undefined }));

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => new EventTarget());
  now.times = 0;
});

/** How often a chat is opened while the server says that it has several programs, and then which one is for new chats. */
async function opened(address: string): Promise<number> {
  window.history.replaceState(null, "", address);
  const shell = () => <LiteShell client={{} as AppClient} launchFolder={"/garden" as FolderPath} />;
  const { draw } = await testPage(shell());
  for (const known of [false, true]) {
    now.known = known;
    await draw(shell());
  }
  return now.times;
}

it("a chat that is shown stays as the server says what new chats run on; a new one begins again", async () => {
  expect(await opened("/lite?chat=chat-1")).toBe(1);
  now.times = 0;
  expect(await opened("/lite")).toBe(2);
});
