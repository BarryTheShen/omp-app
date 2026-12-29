import { afterEach, beforeEach, expect, test } from "bun:test";
import { appendFile, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ChatFile, SPENT } from "../chat-program/chat-file";
import { removeTree } from "../modules/A1/fs/remove-tree";
import { Spending } from "./spending";

let home = "";
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "omp-spending-"));
});
afterEach(() => removeTree(home));

const begin = (): ChatFile =>
  ChatFile.begin(join(home, "sessions"), "/work", (error) => {
    throw error;
  });
const asks = (file: ChatFile, text: string): string =>
  file.append({
    type: "message",
    message: { role: "user", content: [{ type: "text", text }], timestamp: 0 },
  });
/** A reply of 10 tokens that calls a tool; `cost`: null where nobody says what was used. */
const says = (file: ChatFile, cost: number | null, text = "") =>
  file.append({
    type: "message",
    message: {
      role: "assistant",
      content: [
        { type: "text", text },
        { type: "toolCall", id: "1", name: "read", arguments: {} },
      ],
      ...(cost === null
        ? {}
        : {
            usage: {
              input: 1,
              output: 2,
              cacheRead: 3,
              cacheWrite: 4,
              totalTokens: 10,
              cost: { total: cost },
            },
          }),
      stopReason: "stop",
      timestamp: 0,
    },
  });

test("a chat came to all that was answered in it since it began, also on a way it left, and in its helpers' transcripts", async () => {
  const spending = new Spending();
  const file = begin();
  expect(await spending.of(file.path)).toBeNull();
  asks(file, 'it says "role":"assistant" here');
  expect(await spending.of(file.path)).toBeNull();
  says(file, 0.5);
  const second = asks(file, "two");
  // Longer than is read at a time.
  says(file, 0, "long ".repeat(500_000));
  const sum = { cost: 0.5, requests: 2, toolCalls: 2, tokens: 20, subagents: 0, unpriced: 1 };
  expect(await spending.of(file.path)).toEqual(sum);

  file.rewind(second);
  says(file, 0.25);
  // Neither has more than a beginning.
  asks(file.helper("Helper-1"), "help");
  says(file.helper("Helper-2"), 2);
  await appendFile(file.path, '{"type":"message","message":{"role":"assistant"');
  const later = { cost: 2.75, requests: 4, toolCalls: 4, tokens: 40, subagents: 1, unpriced: 1 };
  for (const look of [spending, spending, new Spending()])
    expect(await look.of(file.path)).toEqual(later);
});

test("the chat's summaries and what was asked beside it are paid for too, and are no replies", async () => {
  const file = begin();
  const usage = { input: 1, output: 2, cacheRead: 3, cacheWrite: 4, totalTokens: 10 };
  says(file, 0.5);
  file.append({
    type: "compaction",
    summary: "So far",
    tokensBefore: 9,
    harness: { usage: { ...usage, cost: { total: 1 } } },
  });
  file.append({ type: "compaction", summary: "By a harness that does not say", tokensBefore: 9 });
  file.append({
    type: "custom",
    customType: SPENT,
    data: { usage: { ...usage, cost: { total: 0.25 } } },
  });
  file.append({ type: "custom", customType: "a plugin's", data: { usage } });
  expect(await new Spending().of(file.path)).toEqual({
    cost: 1.75,
    requests: 1,
    toolCalls: 1,
    tokens: 30,
    subagents: 0,
    unpriced: 0,
  });
});

test("a reply that says nothing of what it used counts, and has no price that is missing", async () => {
  const file = begin();
  asks(file, "one");
  says(file, null);
  const [one, other] = await Promise.all([1, 2].map(() => new Spending().of(file.path)));
  expect(one).toEqual({
    cost: 0,
    requests: 1,
    toolCalls: 1,
    tokens: 0,
    subagents: 0,
    unpriced: 0,
  });
  expect(other).toEqual(one ?? null);
});
