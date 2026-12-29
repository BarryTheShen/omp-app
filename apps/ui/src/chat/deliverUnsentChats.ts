import type { AppClient } from "@omp-app/client";
import type { FolderPath } from "@omp-app/contracts";
import { ChatController } from "./controller";
import { deliverUnsent } from "./deliverUnsent";

/** `deliverUnsent` with this app's chats: the full app's and the lite view's. Returns the stop. */
export const deliverUnsentChats = (client: AppClient, folder: FolderPath): (() => void) =>
  deliverUnsent(client, (left) => {
    if ("threadId" in left)
      return new ChatController(
        client,
        { kind: "existing", threadId: left.threadId, sessionFile: null },
        folder,
        left.threadId,
      );
    const { key, ...begins } = left;
    return new ChatController(client, { kind: "new", ...begins }, left.folder, key);
  });
