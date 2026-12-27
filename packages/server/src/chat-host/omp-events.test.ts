import { expect, test } from "bun:test";
import type { AgentSessionEvent } from "@oh-my-pi/pi-coding-agent/session/agent-session-events";
import type { SessionEvent } from "@omp-app/contracts/chat";
import { appEvent } from "./omp-events";

/** omp's event, built from the fields that matter here. */
const said = (fields: Record<string, unknown>): Record<string, unknown> =>
  appEvent(fields as unknown as AgentSessionEvent) as unknown as Record<string, unknown>;

test("a loop's pause and the run's end are the flagged agent_end chat hosts on an older omp send", () => {
  // A retry after an error: the session works on by itself.
  expect(said({ type: "agent_pause", messages: [], yielded: false, awaiting: false })).toEqual({
    type: "agent_end",
    messages: [],
    isTerminal: false,
    yielded: false,
  });
  // The model finished its turn; only a background job can resume the run.
  expect(said({ type: "agent_pause", messages: [], yielded: true, awaiting: true })).toEqual({
    type: "agent_end",
    messages: [],
    isTerminal: false,
    yielded: true,
    awaitingAsyncWork: true,
  });
  expect(said({ type: "agent_end", messages: [] })).toEqual({
    type: "agent_end",
    messages: [],
    isTerminal: true,
    yielded: true,
  });
});

test("a person's message shows the secret omp kept only in its chip", () => {
  const message = {
    role: "user",
    content: [{ type: "text", text: " is the key" }],
    richText: [{ type: "secret", id: "", ref: "KEY_1" }, " is the key"],
  };
  for (const type of ["message_start", "message_end"])
    expect(said({ type, message }).message).toMatchObject({
      content: [{ type: "text", text: "$$KEY_1$$ is the key" }],
    });
});

test("a summary somebody asked for shows as one omp makes by itself does", () => {
  expect([
    said({ type: "manual_compaction_start", mode: "soft" }),
    said({
      type: "manual_compaction_end",
      aborted: false,
      skipped: true,
      errorMessage: "Too small",
    }),
    said({ type: "manual_compaction_end", aborted: true }),
  ]).toEqual([
    { type: "auto_compaction_start", reason: "manual" },
    { type: "auto_compaction_end", aborted: false },
    { type: "auto_compaction_end", aborted: true },
  ]);
});

test("every other event is the one omp sent, not a copy", () => {
  const update = {
    type: "message_update",
    message: { role: "assistant", content: [] },
    assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "a" },
  } as unknown as AgentSessionEvent;
  expect(appEvent(update)).toBe(update as unknown as SessionEvent);
});
