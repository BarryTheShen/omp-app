import {
  type AccessActivity,
  type AccessMachine,
  type AccessPhoneAsk,
  type AccessWork,
  AppFailure,
  DeviceAccessPort,
  type StreamKey,
  streamKey,
} from "@omp-app/contracts";
import type { DeviceAccess } from "../../devices/access/routes";
import type { Logger } from "../../logging";
import type { PortRegistration } from "../../registry/ports";

export interface DeviceAccessPortContext {
  readonly access: DeviceAccess;
  readonly publish: (stream: StreamKey, payload: unknown) => unknown;
  readonly logger?: Logger;
}

/** What a phone sends with one of its requests. */
type PhoneArgs<Op extends AccessPhoneAsk["op"]> = Omit<Extract<AccessPhoneAsk, { op: Op }>, "op">;

const notFound = (): AppFailure =>
  new AppFailure({
    code: "not_found",
    message: "This computer is not set up for agent access.",
    retryable: false,
  });

/** The keys pages hear the machines and their activity on. */
export const DEVICE_ACCESS_CHANGED = streamKey(DeviceAccessPort.name, "changed");
export const DEVICE_ACCESS_ACTIVITY = streamKey(DeviceAccessPort.name, "activity");

export const DEVICE_ACCESS_WORK = streamKey(DeviceAccessPort.name, "workChanged");

/** Publishes what the hub hears to every paired page. */
export function deviceAccessPublishers(publish: DeviceAccessPortContext["publish"]): {
  readonly machinesChanged: (machines: AccessMachine[]) => void;
  readonly activity: (activity: AccessActivity) => void;
  readonly workChanged: (work: AccessWork) => void;
} {
  return {
    machinesChanged: (machines) => publish(DEVICE_ACCESS_CHANGED, { machines }),
    activity: (activity) => publish(DEVICE_ACCESS_ACTIVITY, activity),
    workChanged: (work) => publish(DEVICE_ACCESS_WORK, work),
  };
}

/**
 * Agent access for the pages (#20): the machines, what ran on them, what chats ask for, turning a machine off, ending a
 * job, turning a request down, forgetting a machine. Nothing here gives access: that happens only on the machine, with a
 * password there or with what a phone signed, which passes through here as it is.
 */
export function createDeviceAccessPortRegistration(
  context: DeviceAccessPortContext,
): PortRegistration {
  const { access } = context;
  const phone = (machineId: string, ask: AccessPhoneAsk) => {
    if (access.store.byId(machineId) === undefined) throw notFound();
    return access.hub.phone(machineId, ask);
  };
  return {
    port: DeviceAccessPort,
    context,
    handlers: {
      list: () => ({ machines: access.hub.machines() }),
      history: async (args: unknown) => {
        const { machineId, before, limit } = args as {
          machineId: string;
          before?: number;
          limit?: number;
        };
        if (access.store.byId(machineId) === undefined) throw notFound();
        return { activity: await access.activity.history(machineId, before, limit) };
      },
      off: (args: unknown) => {
        const { machineId } = args as { machineId: string };
        if (access.store.byId(machineId) === undefined) throw notFound();
        const sent = access.hub.off(machineId);
        context.logger?.info("device_access.off_asked", { sent });
        return { sent };
      },
      remove: async (args: unknown) => {
        const { machineId } = args as { machineId: string };
        if (!(await access.store.remove(machineId))) throw notFound();
        return { machines: access.hub.machines() };
      },
      work: () => access.asks.work(),
      deny: async (args: unknown) => {
        await access.asks.deny((args as { id: string }).id);
        return access.asks.work();
      },
      endJob: (args: unknown) => {
        const { machineId, threadId } = args as { machineId: string; threadId: string };
        if (access.store.byId(machineId) === undefined) throw notFound();
        return { sent: access.hub.endJob(machineId, threadId) };
      },
      phoneAdd: async (args: unknown) => {
        const { machineId, ...add } = args as PhoneArgs<"add"> & { machineId: string };
        return { problem: (await phone(machineId, { op: "add", ...add })).problem };
      },
      phoneNumber: (args: unknown) => {
        const { machineId, ...asked } = args as PhoneArgs<"number"> & { machineId: string };
        return phone(machineId, { op: "number", ...asked });
      },
      phoneAllow: async (args: unknown) => {
        const { id, ...signed } = args as Omit<PhoneArgs<"allow">, "threadId" | "chat"> & {
          id: string;
        };
        const ask = access.asks.open(id);
        if (ask === undefined)
          return { problem: "this request was answered already, or taken back" };
        const { machineId, threadId, chat } = ask;
        return {
          problem: (await phone(machineId, { op: "allow", ...signed, threadId, chat })).problem,
        };
      },
      phoneRemove: async (args: unknown) => {
        const { machineId, ...remove } = args as PhoneArgs<"remove"> & { machineId: string };
        return { problem: (await phone(machineId, { op: "remove", ...remove })).problem };
      },
    },
  };
}
