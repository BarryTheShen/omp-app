import type { AppClient } from "@omp-app/client";
import { type FolderPath, SessionFileStore, type ThreadId } from "@omp-app/contracts";
import { type ReactNode, useEffect, useState } from "react";
import { listArgs } from "../../sidebar/listArgs";
import { titleOf } from "../../sidebar/title";
import { Choice } from "./PointRows";

/** How many of the folder's recent chats the list offers. */
const RECENT = 20;

/** A chat that may be given access: its id and its name as the chat list shows it. */
export interface ChatPick {
  readonly threadId: ThreadId;
  readonly name: string;
}

/** The chat an access is for: chosen from the folder's recent chats, the one open beside the panel first. */
export function useChatChoice(
  client: AppClient,
  /** The folder whose recent chats are offered. */
  folder: FolderPath,
  /** The chat open beside the panel; null when none is. */
  current: ThreadId | null,
  /** Chats that are not offered. */
  without?: ReadonlySet<string>,
): {
  readonly chosen: ChatPick | undefined;
  readonly choice: (label: string, disabled: boolean) => ReactNode;
} {
  const [recent, setRecent] = useState<readonly ChatPick[]>([]);
  const [picked, setPicked] = useState<string>("");

  useEffect(() => {
    let live = true;
    client
      .port(SessionFileStore)
      .listSessions({ folder, limit: RECENT, ...listArgs(client) })
      .then(({ sessions }) => {
        if (live)
          setRecent(sessions.map((session) => ({ threadId: session.id, name: titleOf(session) })));
      })
      // No list: only the chat open beside the panel is offered.
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [client, folder]);

  // The chat open beside the panel first, named "This chat"; then the recent ones, none twice.
  const here = current === null ? undefined : recent.find((each) => each.threadId === current);
  const choices = [
    ...(current === null
      ? []
      : [
          {
            threadId: current,
            name: here?.name ?? "This chat",
            label: `This chat: ${here?.name ?? "the open chat"}`,
          },
        ]),
    ...recent
      .filter((each) => each.threadId !== current)
      .map((each) => ({ ...each, label: each.name })),
  ].filter((each) => without?.has(each.threadId) !== true);
  const chosen = choices.find((each) => each.threadId === picked) ?? choices[0];

  return {
    chosen,
    choice: (label, disabled) =>
      chosen !== undefined && (
        <Choice
          label={label}
          value={chosen.threadId}
          choices={choices.map((each) => ({ value: each.threadId, label: each.label }))}
          disabled={disabled}
          className="max-w-full min-w-0 flex-1 justify-between"
          onPick={setPicked}
        />
      ),
  };
}
