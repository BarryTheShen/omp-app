import type { AppClient } from "@omp-app/client";
import { DeviceAccessPort } from "@omp-app/contracts";
import { useEffect, useRef, useState } from "react";
import { desktopBridge } from "../../desktop/bridge";
import { useAccessWork } from "./work";

/**
 * Hands the requests for the computer this desktop window runs on to the window, which shows a notification for each:
 * the person is asked at the computer also while the panel is closed. Only a window on the server that computer is
 * linked to knows of them. Nothing can be allowed from a notification.
 */
export function useRequestNotifications(client: AppClient): void {
  const [bridge] = useState(desktopBridge);
  const { asks } = useAccessWork(bridge === null ? null : client).work;
  const handed = useRef(false);
  useEffect(() => {
    // Also once there are none any more: the window takes its notifications away.
    if (bridge === null || (asks.length === 0 && !handed.current)) return;
    let live = true;
    const hand = async (): Promise<void> => {
      const here = (await bridge.invoke("access_here")) as {
        readonly here?: boolean;
        readonly linked?: { readonly alias: string } | null;
      };
      if (!live || here.here !== true) return;
      const { machines } = await client.port(DeviceAccessPort).list({});
      const id = machines.find(({ alias }) => alias === here.linked?.alias)?.id;
      if (!live) return;
      handed.current = true;
      await bridge.invoke("access_requests", {
        requests: asks
          .filter(({ machineId }) => machineId === id)
          .map(({ threadId, chat, minutes, folders, sudoMinutes, why }) => ({
            threadId,
            chat,
            minutes,
            folders,
            sudoMinutes,
            why,
          })),
      });
    };
    // A desktop app of before, or without agent access: the panel still shows them.
    void hand().catch(() => undefined);
    return () => {
      live = false;
    };
  }, [bridge, client, asks]);
}
