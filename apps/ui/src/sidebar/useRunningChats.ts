import type { AppClient } from "@omp-app/client";
import {
  RUNNING_HARNESSES_SECTION,
  type RunningChat,
  RunningChatsList,
  RunningChatsPort,
  RunningHarnesses,
} from "@omp-app/contracts";
import { useEffect, useMemo, useRef, useState } from "react";
import { naming, noteNamed } from "../chat/harness";
import { follow } from "../follow";
import { lastSeen } from "../lastSeen";
import { keepSameList } from "../same";
import { asItCan } from "../serverCan";
import { useStatusSection } from "../status/useStatus";

/** The running list as this browser saw it last: shown at once, after a reload too, while it is read again. */
const kept = lastSeen<RunningChatsList>("running-chats", (stored) => {
  const parsed = RunningChatsList.safeParse(stored);
  return parsed.success ? parsed.data : undefined;
});

/** Noted as it is shown: a chat's first frame, and what its menu offers, go by it. */
function noted(list: RunningChatsList): RunningChatsList {
  noteNamed(list.chats);
  return list;
}

/**
 * The chats that run on the server, from every folder (D1), kept current: from the status hub's `running` section when
 * the server has one (each change as it sends it, resumed after an outage without reading); else read again each time
 * the server says the list changed. A server from before the list has none to give, and the list stays empty.
 */
export function useRunningChats(client: AppClient): readonly RunningChat[] {
  const [chats, setChats] = useState<readonly RunningChat[]>(() => {
    const last = kept.get();
    return last === undefined ? [] : noted(last).chats;
  });
  const hub = useStatusSection<unknown>(client, "app", "running");
  const others = useStatusSection<unknown>(client, "app", RUNNING_HARNESSES_SECTION).value;
  // Read as it is drawn: put into a state of its own, each change drew the page twice.
  const told = useMemo(() => {
    if (!hub.hub || hub.value === undefined) return null;
    const parsed = RunningChatsList.safeParse(hub.value);
    if (!parsed.success) return null;
    const harnesses = RunningHarnesses.safeParse(others).data ?? {};
    return noted({
      chats: parsed.data.chats.map((chat) => {
        const harness = harnesses[chat.threadId];
        return harness === undefined ? chat : { ...chat, harness };
      }),
    });
  }, [hub.hub, hub.value, others]);
  const shown = useRef(chats);
  if (told !== null) shown.current = keepSameList(shown.current, told.chats);
  useEffect(() => {
    if (told !== null) kept.set(told);
  }, [told]);
  useEffect(() => {
    if (hub.hub) return;
    let active = true;
    const read = (): void => {
      asItCan(
        () => naming(client),
        (as) => client.port(RunningChatsPort).list(as),
      ).then(
        (listed) => {
          if (!active) return;
          noted(listed);
          kept.set(listed);
          setChats(listed.chats);
        },
        () => undefined,
      );
    };
    read();
    const stop = follow(client.subscribe(RunningChatsPort, "changed"), read);
    // Back from an outage: what started or stopped meanwhile.
    const stopOutage = client.onOutage(read);
    return () => {
      active = false;
      stop();
      stopOutage();
    };
  }, [client, hub.hub]);
  return hub.hub ? shown.current : chats;
}
