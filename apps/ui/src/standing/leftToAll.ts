/**
 * A message to all from its press on: it is kept on this device until the server answered. A reload, or a phone that
 * ended the app while the line was down, took its words with it.
 */
import type { AppClient } from "@omp-app/client";
import { Broadcast, BroadcastsPort } from "@omp-app/contracts";
import { sendOnce } from "../chat/sendOnce";
import { UNSENT_FOR_MS } from "../chat/unsent";
import { checkedBy, lastSeen } from "../lastSeen";
import type { ToAllTyped } from "./toAll";
import { zoneHere } from "./words";

const Left = BroadcastsPort.methods.send.args
  .omit({ zone: true })
  .extend({ at: Broadcast.shape.at })
  .array();
/** Those on their way, each with the time of its press. */
const left = lastSeen("to-all-on-its-way", checkedBy(Left));
/** Those that this run of the app sends already, by their `call`. */
const going = new Set<string>();

const others = (call: string) => (left.get() ?? []).filter((one) => one.call !== call);

/** Sends one until the server has it; `at`: when it was pressed. */
export async function sendToAll(
  client: AppClient,
  { text, to, hours, call }: ToAllTyped,
  at: number = Date.now(),
): Promise<Broadcast> {
  const said = { text: text.trim(), to, hours, call };
  going.add(call);
  left.set([...others(call), { ...said, at }]);
  try {
    return await sendOnce(
      client,
      () => client.port(BroadcastsPort).send({ ...said, zone: zoneHere() }),
      Date.now,
      "host.broadcasts",
      call,
    );
  } finally {
    going.delete(call);
    left.set(others(call));
  }
}

/**
 * Sends what a run of the app before this one left on its way, under the same `call`, so that one the server got after
 * all stays one. `back` gets the words of one it does not take, and of one from more than a day ago, which may be about
 * something that is over.
 */
export function sendLeftToAll(
  client: AppClient,
  back: (typed: ToAllTyped, why: string) => void,
): void {
  for (const { at, ...typed } of left.get() ?? []) {
    if (going.has(typed.call)) continue;
    if (Date.now() - at > UNSENT_FOR_MS) {
      left.set(others(typed.call));
      back(typed, "The app was closed before the message was sent, more than a day ago.");
      continue;
    }
    sendToAll(client, typed, at).catch((failure: unknown) =>
      back(typed, failure instanceof Error ? failure.message : String(failure)),
    );
  }
}
