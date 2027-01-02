import type { AppClient } from "@omp-app/client";
import { type ChatHelpers, SessionFilePath, ThreadId } from "@omp-app/contracts";
import { expect, test } from "vitest";
import { KeptHelpers } from "./keptHelpers";

const chat = (id: string, working: number, at: number): ChatHelpers => ({
  threadId: ThreadId.parse(id),
  sessionFile: SessionFilePath.parse(`/sessions/${id}.jsonl`),
  working,
  recent: working,
  at,
});
const listed = (...chats: ChatHelpers[]) => new Map(chats.map((each) => [each.threadId, each]));
const settled = () => new Promise((resolve) => setTimeout(resolve, 5));

/** A server that says who works in a chat; `fails` refuses the next read. */
function server() {
  const asked: string[] = [];
  const state = { fails: false };
  const client = {
    hasCapability: () => true,
    port: () => ({
      read: async ({ scope }: { scope: string }) => {
        asked.push(scope);
        if (state.fails) throw new Error("no line");
        return { sections: { subagents: [{ id: `${scope} ${asked.length}` }], jobs: [] } };
      },
    }),
  } as unknown as AppClient;
  return { asked, state, kept: new KeptHelpers(client) };
}

test("who works in a chat is read ahead once, and again as it changes", async () => {
  const { asked, kept } = server();
  kept.readAhead(listed(chat("a", 1, 10), chat("b", 2, 10)));
  await settled();
  kept.readAhead(listed(chat("a", 1, 10), chat("b", 2, 10)));
  await settled();
  expect(asked).toEqual(["chat:a", "chat:b"]);
  expect(kept.load("chat:a")).toEqual({ subagents: [{ id: "chat:a 1" }] });
  // As many as before, but another one: it is read again.
  kept.readAhead(listed(chat("a", 1, 11), chat("b", 2, 10)));
  await settled();
  expect(asked.slice(2)).toEqual(["chat:a"]);
  expect(kept.load("chat:a")).toEqual({ subagents: [{ id: "chat:a 3" }] });
});

test("a chat of which none works any more is let go, and a read that failed is made again", async () => {
  const { asked, state, kept } = server();
  kept.readAhead(listed(chat("a", 1, 10)));
  await settled();
  kept.readAhead(listed());
  expect(kept.load("chat:a")).toBeNull();
  state.fails = true;
  kept.readAhead(listed(chat("a", 1, 10)));
  await settled();
  state.fails = false;
  kept.readAhead(listed(chat("a", 1, 10)));
  await settled();
  expect(asked).toHaveLength(3);
  expect(kept.load("chat:a")).not.toBeNull();
});
