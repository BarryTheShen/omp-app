/**
 * The wake-ups of the person's chats, kept current, with what was pressed at once: for the web and the iPhone app, no DOM.
 */
import type { AppClient } from "@omp-app/client";
import {
  asSentence,
  type SetWakeUpArgs,
  type WakeUp,
  type WakeUpId,
  WakeUpsPort,
  WakeUpsResult,
} from "@omp-app/contracts";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { keepReading } from "../follow";
import { checkedBy, lastSeen, useLastSeen } from "../lastSeen";
import { useWaitProbe } from "../perf/waits";
import { type Press, Pressed } from "../pressed";

const kept = lastSeen("wake-ups", checkedBy(WakeUpsResult));

/** What was set, and what taken away (null), until the server has it: in a chat's own list and in Settings alike. */
const pressed = new Pressed<WakeUpId, SetWakeUpArgs | null>();

/** Whether the server has them: one from before them wakes no chat. */
export const hasWakeUps = (client: Pick<AppClient, "hasCapability">): boolean =>
  client.hasCapability("host.wake-ups");

/** Sets one, or changes the one with its id: at once here. Rejects with the server's reason. */
export const setWakeUp = (client: AppClient, args: SetWakeUpArgs): Promise<null> =>
  pressed.press(args.id, args, () => client.port(WakeUpsPort).set(args));

/** Takes one away: at once here. Rejects with the server's reason. */
export const removeWakeUp = (client: AppClient, id: WakeUpId): Promise<null> =>
  pressed.press(id, null, () => client.port(WakeUpsPort).remove({ id }));

/** The server's list as the presses make it. When a changed one rings next, only the server knows. */
export function shownWakeUps(
  told: readonly WakeUp[],
  presses: readonly Press<WakeUpId, SetWakeUpArgs | null>[],
): readonly WakeUp[] {
  let shown = told;
  for (const { on: id, as } of presses) {
    if (as === null) {
      shown = shown.filter((each) => each.id !== id);
      continue;
    }
    const before = shown.find((each) => each.id === id);
    const set: WakeUp = {
      title: null,
      last: null,
      ...before,
      ...as,
      by: before?.text === as.text ? before.by : "user",
      next: null,
      waits: false,
      problem: null,
    };
    shown =
      before === undefined ? [...shown, set] : shown.map((each) => (each.id === id ? set : each));
  }
  return shown;
}

export function useWakeUps(
  client: AppClient,
  /** Where they are looked at, for the log of the waits: a chat's own, or all. */
  place: "chat" | "settings",
): {
  /** Every chat's; null while the server has not said. */
  readonly wakeUps: readonly WakeUp[] | null;
  /** Why they could not be read. */
  readonly unread: string | null;
} {
  const there = hasWakeUps(client);
  const [said, setSaid] = useLastSeen(kept);
  const [unread, setUnread] = useState<string | null>(null);
  useEffect(() => {
    if (!there) return;
    let alive = true;
    const stop = keepReading(client, WakeUpsPort, () => {
      client
        .port(WakeUpsPort)
        .list({})
        .then(
          (read) => {
            if (!alive) return;
            setSaid(read);
            setUnread(null);
          },
          (failure: unknown) =>
            alive &&
            setUnread(
              `Could not load the wake-ups. ${asSentence(failure instanceof Error ? failure.message : String(failure))}`,
            ),
        );
    });
    return () => {
      alive = false;
      stop();
    };
  }, [client, there, setSaid]);
  useWaitProbe(client, `${place}: wake-ups`, there && said === null && unread === null, place);
  const presses = useSyncExternalStore(pressed.subscribe, pressed.getSnapshot);
  const wakeUps = useMemo(
    () => (said === null ? null : shownWakeUps(said.wakeUps, presses)),
    [said, presses],
  );
  return { wakeUps: there ? wakeUps : null, unread };
}
