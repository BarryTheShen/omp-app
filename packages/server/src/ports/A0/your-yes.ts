import { type StreamKey, streamKey, YourYesPort } from "@omp-app/contracts";
import { refuseOthers, type YourYesList } from "../../authority/your-yes";
import type { PortHandlerContext, PortRegistration } from "../../registry/ports";

export interface YourYesPortContext {
  readonly list: YourYesList;
  /** Whether what comes over this connection is the user's own word (`authority/seal.ts`). */
  readonly counts: (connectionId: string) => boolean;
  readonly publish: (stream: StreamKey, payload: unknown) => unknown;
}

/** `A0.yourYes`: what needs the user's yes, read by every app and changed by the user alone. */
export function createYourYesRegistration(context: YourYesPortContext): PortRegistration {
  const { list } = context;
  list.subscribe((now) => context.publish(streamKey(YourYesPort.name, "changed"), now));
  return {
    port: YourYesPort,
    context,
    handlers: {
      read: () => list.read(),
      save: async (args: unknown, call: PortHandlerContext) => {
        refuseOthers(context.counts(call.connectionId), "Change this list");
        await list.save((args as { lines: string[] }).lines);
        return list.read();
      },
    },
  };
}
