import type { ChatEvent } from "@omp-app/contracts/chat-host";

/**
 * omp's `agent_end` carries every message of the run, tool results and all, which each reply's own events have already
 * brought: a long run's end was a 3.9 MB frame (1 MB compressed) to every page and phone on the chat, and a phone on a
 * lossy link waited minutes for the small answers queued behind it (the owner's thread replies took 181 s, 2026-12-20).
 * What the pages and apps read of it is how the run's last reply ended (its role, `stopReason` and `errorMessage`: the
 * inbox's "done" or "error", omp's own `#settledRunStatus` rule), so the end goes out with that reply alone and without
 * its content.
 *
 * omp's `auto_compaction_end` carries the compaction's `result` (its summary and what it kept): this chat's was a 1 MB
 * frame (100 KB compressed, 15 s on a link from China, 2026-12-20). Pages and apps read only that compaction ended, so
 * it goes out without it. Any other event is as it was.
 */
export function lightEvent(event: ChatEvent): ChatEvent {
  if (event.type === "auto_compaction_end") {
    const { result: _result, ...rest } = event;
    return { ...rest, result: undefined };
  }
  if (event.type !== "agent_end") return event;
  const last = event.messages.findLast((message) => message.role === "assistant");
  return {
    ...event,
    messages: last === undefined ? [] : [{ ...last, content: [] }],
  };
}
