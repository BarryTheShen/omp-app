/**
 * What waits for the reply's end, as the rows above the box list it (`QueueRows`): your own messages first, then the
 * notices, each kind in omp's order. In omp's order alone three notices took the rows there are, and the message just
 * sent was the one hidden. One still on its way stands where omp will put it: a steer under the follow-ups changed
 * places with them once omp had it.
 */
import { type AppNotice, splitAppNotice } from "@omp-app/contracts";
import type { ChatQueue, GoingMessage } from "../../ui/src/chat/store";

export interface Queued {
  /** Its place in omp's queue: two messages can have the same text. */
  readonly key: string;
  readonly message: string;
  readonly queue: "steering" | "followUp";
  readonly pictures: number;
  /** Still on its way to the server. */
  readonly going: boolean;
  /** The reply has it, and nobody can take it back: it stands here until the chat shows it (`ChatQueue.taken`). */
  readonly taken: boolean;
  /** What a notice says; null for a message of yours. */
  readonly notice: AppNotice | null;
}

export function queuedMessages(queue: ChatQueue, going: readonly GoingMessage[]): Queued[] {
  const waits = (name: "steering" | "followUp") =>
    queue[name].map((message, index) => ({
      key: `${name}-${index}`,
      message,
      queue: name,
      pictures: queue.images[name][index]?.length ?? 0,
      going: false,
      taken: false,
      notice: splitAppNotice(message),
    }));
  const goes = (name: "steering" | "followUp") =>
    going
      .filter((message) => message.queue === name)
      .map(({ sendId, text, images, taken }) => ({
        key: sendId,
        message: text,
        queue: name,
        pictures: images.length,
        going: taken !== true,
        taken: false,
        notice: splitAppNotice(text),
      }));
  const all: Queued[] = [
    ...queue.taken.map(({ text, images }, index) => ({
      key: `taken-${index}`,
      message: text,
      queue: "steering" as const,
      pictures: images.length,
      going: false,
      taken: true,
      notice: splitAppNotice(text),
    })),
    ...waits("steering"),
    ...goes("steering"),
    ...waits("followUp"),
    ...goes("followUp"),
  ];
  return [
    ...all.filter((each) => each.notice === null),
    ...all.filter((each) => each.notice !== null),
  ];
}
