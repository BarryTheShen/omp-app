import type { AgentSession } from "@oh-my-pi/pi-coding-agent/session/agent-session";
import { withAppNotice } from "@omp-app/contracts/app-notice";
import type { LeaveNoticeParams } from "@omp-app/contracts/chat-host";

/** omp's kind of message for them: drawn as a notice, and never taken for the user's own. */
const CUSTOM_TYPE = "app-notice";

/**
 * Notices put into the chat without starting a turn (`leave_notice`). With none running a notice stands in the transcript
 * at once and is read with the turn that comes; a running one reads it at its next step, once the command it waits for is
 * done. It is there once it stands in the transcript, which is when `leave` settles: one still on its way as the chat ends
 * was not read.
 */
export class LeftNotices {
  readonly #session: AgentSession;
  /** By its id: the server that takes this chat over asks again for what it has not heard was read. */
  readonly #left = new Map<string, Promise<void>>();
  readonly #ended = Promise.withResolvers<never>();

  constructor(session: AgentSession) {
    this.#session = session;
    this.#ended.promise.catch(() => undefined);
  }

  leave(notice: LeaveNoticeParams): Promise<void> {
    const before = this.#left.get(notice.id);
    if (before !== undefined) return before;
    const there = this.#put(notice);
    this.#left.set(notice.id, there);
    there.catch(() => this.#left.delete(notice.id));
    return there;
  }

  /** The chat ends: what was not read yet no longer will be. */
  end(): void {
    this.#ended.reject(new Error("The chat ended before it read this."));
  }

  async #put({ id, source, text }: LeaveNoticeParams): Promise<void> {
    const there = Promise.withResolvers<void>();
    const stop = this.#session.subscribe((event) => {
      if (event.type !== "message_end" || event.message.role !== "custom") return;
      if ((event.message.details as { readonly id?: unknown } | undefined)?.id === id)
        there.resolve();
    });
    try {
      await this.#session.sendCustomMessage(
        {
          customType: CUSTOM_TYPE,
          content: withAppNotice(source, text),
          display: true,
          details: { source, id },
          attribution: "agent",
        },
        // Not a steer: omp puts the command that runs into the background to read one of those at once. With no turn
        // running an aside would start one.
        this.#session.isStreaming ? { deliverAs: "aside" } : undefined,
      );
      await Promise.race([there.promise, this.#ended.promise]);
    } finally {
      stop();
    }
  }
}
