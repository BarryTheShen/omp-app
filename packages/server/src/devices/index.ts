/**
 * Device pairing on the server: the paired devices (`store.ts`), pairing in progress (`pairing.ts`), which device each
 * connection is (`connections.ts`), the key's cookie (`cookie.ts`), the `/pair/*` routes (`http.ts`), and which of the
 * devices bring the user's own word (`authority/seal.ts`).
 */
import { Seal } from "../authority/seal";
import type { Logger } from "../logging";
import { DeviceConnections } from "./connections";
import { PairingDesk, type PairingDeskOptions } from "./pairing";
import { ShownCodes } from "./shown-codes";
import { DeviceStore } from "./store";

export interface DevicePairing {
  readonly store: DeviceStore;
  readonly desk: PairingDesk;
  /** The codes that screens of paired devices show to scan. */
  readonly shown: ShownCodes;
  readonly connections: DeviceConnections;
  readonly seal: Seal;
}

export interface DevicePairingOptions extends Omit<PairingDeskOptions, "framedBefore"> {
  readonly appDataDir: string;
  readonly logger?: Logger;
}

/** The server's pairing state, with the paired devices read from the app data folder. */
export async function openDevicePairing(options: DevicePairingOptions): Promise<DevicePairing> {
  const store = await DeviceStore.open({
    appDataDir: options.appDataDir,
    ...(options.logger === undefined ? {} : { logger: options.logger }),
  });
  // A request from a panel says whether a device paired from the same app before: the store knows.
  const desk = new PairingDesk({
    ...options,
    framedBefore: (framedBy) => store.namedFramedBy(framedBy),
  });
  const shown = new ShownCodes(options);
  const connections = new DeviceConnections();
  const seal = await Seal.open({ ...options, devices: () => store.known() });
  // A removed device's open pages are disconnected at once, and then nothing it began can let it in again.
  store.onRemoved((deviceId) => {
    connections.closeDevice(deviceId);
    desk.revoke();
    shown.revoke();
    seal.removed(deviceId);
  });
  return { store, desk, shown, connections, seal };
}

export { DeviceConnections } from "./connections";
export { deviceCookie, deviceKeyOf, deviceKeyOfProtocols, offeredProtocols } from "./cookie";
export { pairingRoute } from "./http";
export {
  createMachineNames,
  forwardedTailnetAddress,
  type MachineNamer,
  tailscaleWhois,
} from "./machine";
export { PairingDesk } from "./pairing";
export { DeviceStore, deviceKeyHash } from "./store";
export { DeviceVersions } from "./versions";
