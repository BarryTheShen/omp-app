import { NewChatStore } from "@omp-app/contracts";
import type { PortRegistration } from "../../../registry/ports";
import type { A1PortContext } from "./context";
import { assertNotAborted, createA1PortRegistration } from "./helper";

/** What the person's new chats begin as; every change goes to every connected app as `changed`. */
export function createNewChatStoreRegistration(context: A1PortContext): PortRegistration {
  return createA1PortRegistration(
    NewChatStore,
    {
      read: () => context.newChatStore.read(),
      set: async (args, handlerContext) => {
        assertNotAborted(handlerContext);
        return context.newChatStore.set(args);
      },
    },
    context.publish,
    [{ event: "changed", subscribe: (listener) => context.newChatStore.subscribe(listener) }],
    context.watchStreamActivity,
  );
}
