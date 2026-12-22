import { splitAppNotice } from "@omp-app/contracts";
import { useEffect, useRef } from "react";
import type { ChatQueue, GoingMessage } from "./store";

type QueueName = "steering" | "followUp";
/** A message that waits for the reply: its words, and which of omp's queues it is in, or on its way to. */
interface Waiting {
  readonly message: string;
  readonly queue: QueueName;
}

/**
 * The person's message queued last, for Alt+Up: one still on its way is newer than those omp has. A notice that waits
 * there (a thread's news, a wake-up) is not theirs to take into the box.
 */
export function lastQueued(queue: ChatQueue, going: readonly GoingMessage[]): Waiting | null {
  const sent = going.at(-1);
  if (sent !== undefined) return { message: sent.text, queue: sent.queue };
  for (const name of ["followUp", "steering"] as const) {
    const message = queue[name].findLast((each) => splitAppNotice(each) === null);
    if (message !== undefined) return { message, queue: name };
  }
  return null;
}

/**
 * What a message asked back does now: `take` it out of omp's queue, `wait` for it to arrive there first, or `gone`:
 * its reply has begun, or the send failed (which gives it back by itself).
 */
export function takeBackStep(
  { message, queue: name }: Waiting,
  queue: ChatQueue,
  going: readonly GoingMessage[],
): "take" | "wait" | "gone" {
  if (queue[name].includes(message)) return "take";
  return going.some((each) => each.text === message && each.queue === name) ? "wait" : "gone";
}

/**
 * Takes a queued message back into the box with `take`, also one that is still on its way to omp: that is taken as soon
 * as omp has it. On a slow link Edit or Alt+Up right after a send found nothing to take, for as long as "Sending…"
 * showed. Shared by the web and the phone.
 */
export function useTakeBack(
  queue: ChatQueue,
  going: readonly GoingMessage[],
  take: (message: string, queue: QueueName) => void,
): (message: string, queue: QueueName) => void {
  const wanted = useRef<Waiting | null>(null);
  const takeNow = useRef(take);
  takeNow.current = take;
  useEffect(() => {
    const one = wanted.current;
    if (one === null) return;
    const step = takeBackStep(one, queue, going);
    if (step === "wait") return;
    wanted.current = null;
    if (step === "take") takeNow.current(one.message, one.queue);
  }, [queue, going]);
  return (message, name) => {
    const one: Waiting = { message, queue: name };
    if (takeBackStep(one, queue, going) === "wait") wanted.current = one;
    else take(message, name);
  };
}
