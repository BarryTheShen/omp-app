import { createAppClient, type WebSocketLike } from "@omp-app/client";
import { ChatSessionPort, FolderPath } from "@omp-app/contracts";
import { realTest } from "./real-omp";

/** Tests that begin a chat of another program than omp in their folder, as a request does: no page has a button for it yet. */
export const otherTest = realTest.extend<{ newChatOf: (harness: string) => Promise<string> }>({
  newChatOf: async ({ realApp }, use) => {
    const clients: { dispose(): void }[] = [];
    await use(async (harness) => {
      const { origin, token } = realApp;
      const client = createAppClient({
        url: `${origin.replace(/^http/, "ws")}/ws`,
        token,
        webSocketFactory: (url) =>
          new WebSocket(url, {
            headers: { origin },
          } as unknown as string[]) as unknown as WebSocketLike,
        reconnect: { maxAttempts: 1 },
      });
      clients.push(client);
      const { threadId } = await client.port(ChatSessionPort).open({
        folderPath: FolderPath.parse(realApp.folder),
        start: "new",
        harness,
        harnesses: true,
      });
      return threadId;
    });
    for (const client of clients) client.dispose();
  },
});
