import type { McpCommandServerSummary } from "@omp-app/contracts";
import { useCallback, useState } from "react";

/** A chat as the browser's controller and the phone's both ask it. */
interface Chat {
  mcpServers(): Promise<readonly McpCommandServerSummary[]>;
}

/** What each chat answered last: its rows say so at once the next time the page opens. */
const answered = new WeakMap<Chat, readonly McpCommandServerSummary[]>();

/**
 * Which MCP servers the open chat has, and how each does. Null while it has not said: a row then says nothing of the
 * chat, where "not in this chat yet" stood under every server until the answer came, and for good when it did not.
 */
export function useMcpLive(chat: Chat | null): {
  readonly live: readonly McpCommandServerSummary[] | null;
  readonly readLive: () => Promise<void>;
} {
  const [, draw] = useState({});
  const readLive = useCallback(
    async () =>
      chat?.mcpServers().then(
        (servers) => {
          answered.set(chat, servers);
          draw({});
        },
        () => undefined,
      ),
    [chat],
  );
  return { live: chat === null ? [] : (answered.get(chat) ?? null), readLive };
}
