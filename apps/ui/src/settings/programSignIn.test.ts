import type { AppClient } from "@omp-app/client";
import { FolderPath, type HarnessInfo } from "@omp-app/contracts";
import type { HostDialogRequest } from "@omp-app/contracts/chat-host";
import { expect, test, vi } from "vitest";
import { SignInChat, signInPrograms, signInQuestion } from "./programSignIn";

const FOLDER = FolderPath.parse("/work");
const ticks = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A server whose chats open once the test says so, each under the next id. */
function server() {
  const opens: { args: unknown; answer: PromiseWithResolvers<{ threadId: string }> }[] = [];
  const closed: string[] = [];
  let relinked = (): void => undefined;
  let heard: (payload: unknown) => void = () => undefined;
  const client = {
    hasCapability: () => false,
    onNewLink: (listener: () => void) => {
      relinked = listener;
      return () => undefined;
    },
    subscribe: async (_port: unknown, _event: unknown, { onEvent }: { onEvent: typeof heard }) => {
      heard = onEvent;
      return { unsubscribe: async () => undefined };
    },
    port: () => ({
      open: (args: unknown) => {
        const answer = Promise.withResolvers<{ threadId: string }>();
        opens.push({ args, answer });
        return answer.promise;
      },
      close: async ({ threadId }: { threadId: string }) => void closed.push(threadId),
      request: async () => ({ providers: [] }),
      answer: async () => null,
    }),
  } as unknown as AppClient;
  return {
    client,
    opens,
    closed,
    relink: () => relinked(),
    say: (payload: unknown) => heard(payload),
  };
}

test("the chat of a sign-in is one of its own, and is closed also by leaving while it still opens", async () => {
  const { client, opens, closed } = server();
  const left = new SignInChat(client, "other", FOLDER);
  left.close();
  const stays = new SignInChat(client, "other", FOLDER);
  expect(opens.map(({ args }) => args)).toEqual([
    { folderPath: FOLDER, start: "new", harness: "other", apart: true },
    { folderPath: FOLDER, start: "new", harness: "other", apart: true },
  ]);
  opens[0]?.answer.resolve({ threadId: "a" });
  opens[1]?.answer.resolve({ threadId: "b" });
  await ticks();
  expect(closed).toEqual(["a"]);
  expect(stays.getState()).toEqual({ kind: "open" });
  stays.close();
  expect(closed).toEqual(["a", "b"]);
});

test("a program that does not start says why, and is started again when asked to", async () => {
  const { client, opens } = server();
  const chat = new SignInChat(client, "other", FOLDER);
  const heard = vi.fn();
  chat.subscribe(heard);
  opens[0]?.answer.reject(new Error("It is not installed."));
  await ticks();
  expect(chat.getState()).toEqual({ kind: "failed", problem: "It is not installed." });
  chat.retry();
  expect(chat.getState()).toEqual({ kind: "opening" });
  opens[1]?.answer.resolve({ threadId: "b" });
  await expect(chat.loginProviders()).resolves.toEqual([]);
  expect(chat.getState()).toEqual({ kind: "open" });
  expect(heard).toHaveBeenCalledTimes(3);
});

test("a new link takes the chat back, as the server let it go with the old one; its question is still there", async () => {
  const { client, opens, relink, say } = server();
  const chat = new SignInChat(client, "other", FOLDER);
  opens[0]?.answer.resolve({ threadId: "a" });
  await ticks();
  const request = { id: "1", method: "ui.input", params: { title: "The key", secret: true } };
  say({ kind: "host_request", request });
  relink();
  expect(opens[1]?.args).toEqual({ threadId: "a" });
  opens[1]?.answer.resolve({ threadId: "a" });
  await ticks();
  expect(chat.store.getSnapshot().requests).toEqual([request]);
});

test("a question without a page is a sign-in's in Settings' own chat alone", () => {
  const key = { id: "1", method: "ui.input", params: { title: "The key" } } as HostDialogRequest;
  expect(signInQuestion([key], true)).toBe(key);
  expect(signInQuestion([key], false)).toBeUndefined();
});

test("the programs to sign in to are those beside omp that can, each as it keeps its accounts", () => {
  const program = (id: string, more: Partial<HarnessInfo> = {}): HarnessInfo => ({
    id,
    name: id.toUpperCase(),
    version: null,
    ...more,
  });
  expect(
    signInPrograms([
      program("omp"),
      program("a", { methods: ["prompt"] }),
      program("b", { methods: ["login"] }),
      program("c", { methods: ["login"], features: ["accounts"] }),
    ]),
  ).toEqual([
    { id: "b", name: "B", severalAccounts: false },
    { id: "c", name: "C", severalAccounts: true },
  ]);
});
