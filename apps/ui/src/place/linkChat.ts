import { ThreadId, WorkThreadId } from "@omp-app/contracts";
import { dropFromAddress } from "../address";

/** The chat a link names, and the thread of its Workbench when it names one. */
export interface LinkedChat {
  readonly chat: ThreadId;
  readonly thread: WorkThreadId | null;
}

/**
 * What the address names (`#chat=<id>`: the lite view's "Open in the full app", #2843; with `&thread=<id>`, a thread
 * pressed there), taken out of the address so a reload shows what the page shows by then; null when it names no chat, or
 * not a chat's id.
 */
export function takeLinkChat(): LinkedChat | null {
  const linked = new URLSearchParams(window.location.hash.slice(1));
  if (!linked.has("chat")) return null;
  dropFromAddress("chat");
  dropFromAddress("thread");
  const chat = ThreadId.safeParse(linked.get("chat"));
  const thread = WorkThreadId.safeParse(linked.get("thread"));
  return chat.success ? { chat: chat.data, thread: thread.success ? thread.data : null } : null;
}
