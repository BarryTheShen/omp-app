import type { AppClient } from "@omp-app/client";
import { type DeviceOverview, DevicesPort } from "@omp-app/contracts";
import { useMemo } from "react";
import { type ItemEdit, pressedItems } from "../pressed";
import { usePresses } from "../useAtPress";

/** What Settings → App → Devices does. */
export interface DeviceEdits {
  /** A request's answer is on its way: the next one moved up to where its buttons were, and waits. */
  readonly answering: boolean;
  readonly allow: (requestId: string) => void;
  readonly deny: (requestId: string) => void;
  readonly rename: (deviceId: string, name: string) => void;
  readonly remove: (deviceId: string) => void;
}

/**
 * The devices with what was pressed on them: a request answered and a device removed are gone, a new name stands. The
 * server answers with the whole list (`answered`); refused, the device is as it was and `say` hears why (null: a press
 * just made, no refusal any more).
 */
export function useDeviceEdits(
  client: AppClient,
  overview: DeviceOverview | null,
  answered: (now: DeviceOverview) => void,
  say: (failure: unknown) => void,
): readonly [DeviceOverview | null, DeviceEdits] {
  const [pressed, presses] = usePresses<string, ItemEdit<{ readonly name: string }>>();
  const shown = useMemo(
    () =>
      overview === null || presses.length === 0
        ? overview
        : {
            ...overview,
            requests: [...pressedItems(overview.requests, presses, (request) => request)],
            devices: [
              ...pressedItems(overview.devices, presses, (device, { name }) => ({
                ...device,
                name,
              })),
            ],
          },
    [overview, presses],
  );
  const devices = client.port(DevicesPort);
  const act = (
    on: string,
    as: ItemEdit<{ readonly name: string }>,
    send: () => Promise<DeviceOverview>,
  ): void => {
    say(null);
    pressed.press(on, as, send).then(answered, say);
  };
  return [
    shown,
    {
      answering: overview?.requests.some(({ id }) => presses.some(({ on }) => on === id)) === true,
      allow: (requestId) => act(requestId, { gone: true }, () => devices.allow({ requestId })),
      deny: (requestId) => act(requestId, { gone: true }, () => devices.deny({ requestId })),
      rename: (deviceId, name) =>
        act(deviceId, { fields: { name } }, () => devices.rename({ deviceId, name })),
      remove: (deviceId) => act(deviceId, { gone: true }, () => devices.remove({ deviceId })),
    },
  ];
}
