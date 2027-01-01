import type { AppClient } from "@omp-app/client";
import { type AccessAsk, DeviceAccessPort } from "@omp-app/contracts";
import { useEffect, useRef, useState } from "react";
import { desktopBridge } from "../../desktop/bridge";
import { useAccessWork } from "./work";

/**
 * Hands the requests for the computer this desktop window runs on to the window, which shows a notification for each:
 * the person is asked at the computer also while the panel is closed. Only a window on the server that computer is
 * linked to knows of them. A notification can deny, and allows nothing.
 */
export function useRequestNotifications(client: AppClient): void {
  const [bridge] = useState(desktopBridge);
  const { asks } = useAccessWork(bridge === null ? null : client).work;
  /** The requests the window shows; null before it was handed any. */
  const handed = useRef<readonly AccessAsk[] | null>(null);
  useEffect(() => {
    // Also once there are none any more: the window takes its notifications away.
    if (bridge === null || (asks.length === 0 && handed.current === null)) return;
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
      const own = asks.filter(({ machineId }) => machineId === id);
      handed.current = own;
      await bridge.invoke("access_requests", {
        requests: own.map(({ threadId, chat, minutes, folders, sudoMinutes, why }) => ({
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
  // Deny on a notification: the window names the chat, and its request as it stands now is denied.
  useEffect(() => {
    if (bridge === null) return;
    const deny = (event: Event): void => {
      const ask = handed.current?.find(
        ({ threadId }) => threadId === (event as CustomEvent).detail,
      );
      if (ask !== undefined)
        void client
          .port(DeviceAccessPort)
          .deny({ id: ask.id })
          .catch(() => undefined);
    };
    window.addEventListener("omp-app:deny-access", deny);
    return () => window.removeEventListener("omp-app:deny-access", deny);
  }, [bridge, client]);
}
