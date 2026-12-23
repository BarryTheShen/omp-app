import type { AppClient } from "@omp-app/client";
import type { FolderPath } from "@omp-app/contracts";
import { ChatController } from "./controller";
import { deliverUnsent } from "./deliverUnsent";

/** `deliverUnsent` with this app's chats: the full app's and the lite view's. Returns the stop. */
export const deliverUnsentChats = (client: AppClient, folder: FolderPath): (() => void) =>
  deliverUnsent(client, (left) =>
    "threadId" in left
      ? new ChatController(
          client,
          { kind: "existing", threadId: left.threadId, sessionFile: null },
          folder,
          left.threadId,
        )
      : new ChatController(client, { kind: "new", folder: left.folder }, left.folder, left.key),
  );
