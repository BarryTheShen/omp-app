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
        `Could not change the model: ${failure instanceof Error ? failure.message : String(failure)}`,
        "error",
      ),
    );
