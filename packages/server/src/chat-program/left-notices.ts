/**
 * What the app puts into a chat without a run (`leave_notice`), for every harness but omp, whose own is
 * `chat-host/left-notices.ts`: it stands there at once, and the chat's model is given it with the next request.
 */
import { withAppNotice } from "@omp-app/contracts/app-notice";
import type { LeaveNoticeParams } from "@omp-app/contracts/chat-host";
import type { ChatMethods } from "./frame";

/** One as it stands in the chat's file: in omp's form, which every app draws as a notice. */
export interface LeftNotice {
  readonly customType: "app-notice";
  readonly content: string;
  readonly display: true;
  readonly details: Pick<LeaveNoticeParams, "id" | "source">;
}

/** `leave` puts one into the chat, and is done once it stands there. `given`: its words as the chat may have them. */
export function leavingNotices(
  leave: (notice: LeftNotice) => Promise<void>,
  given: (text: string) => string,
) {
  /** By its id: the server that takes the chat over asks again for what it has not heard was read. */
  const left = new Map<string, Promise<void>>();
  return {
    leave_notice: async ({ id, source, text }) => {
      let there = left.get(id);
      if (there === undefined) {
        const content = withAppNotice(source, given(text));
        there = leave({
          customType: "app-notice",
          content,
          display: true,
          details: { source, id },
        });
        left.set(id, there);
        there.catch(() => left.delete(id));
      }
      await there;
      return {};
    },
  } satisfies ChatMethods;
}
