import { asSentence } from "@omp-app/contracts";
import type { ChatController } from "../chat/controller";
import type { ChatModel } from "../chat/store";

/** Gives a chat the model picked in the palette. A refusal is said: the next message would go to the model before it. */
export const pickModel = (
  controller: Pick<ChatController, "setModel" | "store">,
  model: ChatModel,
): Promise<void> =>
  controller
    .setModel(model)
    .catch((failure: unknown) =>
      controller.store.toast(
        `Could not switch the model. ${asSentence(failure instanceof Error ? failure.message : String(failure))}`,
        "error",
      ),
    );
