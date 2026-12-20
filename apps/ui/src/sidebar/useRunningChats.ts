import type { AppClient } from "@omp-app/client";
import { type RunningChat, RunningChatsList, RunningChatsPort } from "@omp-app/contracts";
import { useEffect, useState } from "react";
import { follow } from "../follow";
import { lastSeen } from "../lastSeen";
import { useStatusSection } from "../status/useStatus";

/** The running list as this browser saw it last: shown at once, after a reload too, while it is read again. */
const kept = lastSeen<RunningChatsList>("running-chats", (stored) => {
  const parsed = RunningChatsList.safeParse(stored);
  return parsed.success ? parsed.data : undefined;
});

/**
 * The chats that run on the server, from every folder (D1), kept current: from the status hub's `running` section when
 * the server has one (each change as it sends it, resumed after an outage without reading); else read again each time
 * the server says the list changed. A server from before the list has none to give, and the list stays empty.
 */
export function useRunningChats(client: AppClient): readonly RunningChat[] {
  const [chats, setChats] = useState<readonly RunningChat[]>(() => kept.get()?.chats ?? []);
  const hub = useStatusSection<unknown>(client, "app", "running");
  useEffect(() => {
    if (!hub.hub || hub.value === undefined) return;
    const parsed = RunningChatsList.safeParse(hub.value);
    if (!parsed.success) return;
    kept.set(parsed.data);
    setChats(parsed.data.chats);
  }, [hub.hub, hub.value]);
  useEffect(() => {
    if (hub.hub) return;
    let active = true;
    const read = (): void => {
      client
        .port(RunningChatsPort)
        .list({})
        .then(
          (listed) => {
            if (!active) return;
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
  return chats;
}
