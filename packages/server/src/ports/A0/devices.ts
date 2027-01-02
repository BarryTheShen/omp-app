import {
  AppFailure,
  type DeviceList,
  type DeviceOverview,
  DevicesPort,
  type DevicesVouched,
  type PairingCode,
  type ShownCode,
  type ShownCodeState,
  type StreamKey,
  streamKey,
} from "@omp-app/contracts";
import type { DevicePairing, DeviceVersions } from "../../devices";
import type { Logger } from "../../logging";
import type { PortHandlerContext, PortRegistration } from "../../registry/ports";

export interface DevicesPortContext {
  readonly pairing: DevicePairing;
  /** What each device runs. */
  readonly versions: DeviceVersions;
  /** Publishes an event into the replay hub: every paired page hears the list change. */
  readonly publish: (stream: StreamKey, payload: unknown) => unknown;
  /** What to open on a new device: the address other devices open the app at, else the loopback one. */
  readonly address: () => string;
  readonly logger?: Logger;
}

const notFound = (message: string): AppFailure =>
  new AppFailure({ code: "not_found", message, retryable: false });

/**
 * Paired devices for the pages of paired devices (and of the launch link): the list with the requests waiting, a name
 * changed, a device removed, a request allowed or turned down, a one-time code. Every change reaches every page as
 * `changed`.
 */
export function createDevicesPortRegistration(context: DevicesPortContext): PortRegistration {
  const { store, desk, connections, seal } = context.pairing;
  const list = (): DeviceList => ({ devices: store.list(), requests: desk.waiting() });
  const overview = (call: PortHandlerContext): DeviceOverview => ({
    ...list(),
    thisDeviceId: connections.deviceOf(call.connectionId),
  });
  const vouched = (): DevicesVouched => ({
    mark: seal.mark,
    devices: store.list().flatMap(({ id }) => (seal.knows(id) ? [id] : [])),
  });
  const changed = streamKey(DevicesPort.name, "changed");
  const publish = () => context.publish(changed, list());
  store.subscribe(publish);
  desk.subscribe(publish);
  return {
    port: DevicesPort,
    context,
    handlers: {
      list: (_args: unknown, call: PortHandlerContext) => overview(call),
      versions: async () => ({ devices: await context.versions.read() }),
      rename: async (args: unknown, call: PortHandlerContext) => {
        const { deviceId, name } = args as { deviceId: string; name: string };
        if (!(await store.rename(deviceId, name))) throw notFound("This device is not paired.");
        return overview(call);
      },
      remove: async (args: unknown, call: PortHandlerContext) => {
        const { deviceId } = args as { deviceId: string };
        if (!(await store.remove(deviceId))) throw notFound("This device is not paired.");
        context.versions.forget(deviceId);
        context.logger?.info("device.removed", { device: deviceId.slice(0, 8) });
        return overview(call);
      },
      allow: (args: unknown, call: PortHandlerContext) => {
        const { requestId } = args as { requestId: string };
        if (!desk.allow(requestId, connections.deviceOf(call.connectionId)))
          throw notFound("This request is no longer active.");
        return overview(call);
      },
      askedFrom: () => ({ requests: desk.askedFrom() }),
      deny: (args: unknown, call: PortHandlerContext) => {
        const { requestId } = args as { requestId: string };
        if (!desk.deny(requestId)) throw notFound("This request is no longer active.");
        return overview(call);
      },
      showCode: async (): Promise<ShownCode> => {
        const made = await context.pairing.shown.show(context.address());
        context.logger?.info("device.code_shown");
        return made;
      },
      shownCode: (args: unknown): ShownCodeState =>
        context.pairing.shown.state((args as { id: string }).id),
      answerCode: (args: unknown, call: PortHandlerContext): ShownCodeState => {
        const { id, requestId, allow } = args as {
          id: string;
          requestId: string;
          allow: boolean;
        };
        const by = connections.deviceOf(call.connectionId);
        return context.pairing.shown.answer(id, requestId, allow, by);
      },
      hideCode: (args: unknown) => {
        context.pairing.shown.hide((args as { id: string }).id);
        return {};
      },
      vouched,
      vouchFor: async (args: unknown, call: PortHandlerContext) => {
        const { deviceId } = args as { deviceId: string };
        if (!seal.counts(connections.deviceOf(call.connectionId)))
          throw new AppFailure({
            code: "permission",
            message: "Confirm this on a device that is already verified as yours.",
            retryable: false,
          });
        if (!(await seal.letIn(deviceId)))
          throw notFound("Open the app on that device once, then confirm it here again.");
        context.logger?.info("device.vouched", { device: deviceId.slice(0, 8) });
        return vouched();
      },
      newCode: (_args: unknown, call: PortHandlerContext): PairingCode => {
        const made = desk.newCode(connections.deviceOf(call.connectionId));
        return {
          code: made.code,
          expiresAt: new Date(made.expiresAt).toISOString(),
          address: context.address(),
        };
      },
    },
  };
}
