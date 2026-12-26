import { type SessionPinChanged, SessionPinStore } from "@omp-app/contracts";
import type { PortRegistration } from "../../../registry/ports";
import type { A1PortContext } from "./context";
import { assertNotAborted, createA1PortRegistration } from "./helper";

export function createSessionPinStoreRegistration(context: A1PortContext): PortRegistration {
  // One stream for every pin change, the one the chat lists follow (`SessionPinStore` "changed", no scope). Published
  // under each session's own scope, the changes reached no list at all: a pin set in one app or by omp showed in the
  // others only after a restart (live test, round 30).
  const bindings = [
    {
      event: "changed",
      subscribe: (listener: (payload: unknown) => void) =>
        context.sessionPinStore.subscribe(listener as (change: SessionPinChanged) => void),
    },
  ];
  return createA1PortRegistration(
    SessionPinStore,
    {
      list: async (_args, handlerContext) => {
        assertNotAborted(handlerContext);
        return context.sessionPinStore.list();
      },
      set: async (args, handlerContext) => {
        assertNotAborted(handlerContext);
        return context.sessionPinStore.set(args);
      },
    },
    context.publish,
    bindings,
    context.watchStreamActivity,
  );
}
