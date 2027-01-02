/**
 * A chat's own actions, as the web's chat menu has them (`Sidebar.tsx`): Pin or Unpin, Move to Agents (or, for a
 * persistent agent, back to Chats, whether it may message everyone and whether it takes the feature requests), its
 * wake-ups, Continue in another program where the server has one, Rename, Stop running while it runs, Add to the to-do
 * list, and Delete once omp wrote its file. The chat list's touch-and-hold menu and the chat's title menu show the same
 * ones.
 */
import { Alert } from "react-native";
import { GO_ON } from "../../ui/src/goOn/goOn";
import { PERSISTENT } from "../../ui/src/standing/persistentChats";
import { WAKE_UPS } from "../../ui/src/wakeUps/words";
import type { ChatRow } from "./chatRows";
import type { IconName } from "./chrome";
import type { ChatList } from "./useChatList";

export interface ChatAction {
  readonly label: string;
  readonly icon: IconName;
  readonly act: () => void;
  readonly destructive?: boolean;
}

/**
 * `run` carries out an action and says when it failed (`what` is the failure's first words); `deleted` follows a
 * delete that went through.
 */
export function chatActions(
  row: ChatRow,
  list: ChatList,
  run: (what: string, action: () => Promise<void>) => void,
  /** Opens its wake-ups (`WakeUpsSheet`); null: the server has none. */
  wakeUps: (() => void) | null,
  deleted?: () => void,
): ChatAction[] {
  return [
    ...(row.persistent
      ? []
      : [
          {
            label: row.pinned ? "Unpin" : "Pin",
            icon: row.pinned ? ("pin.slash" as const) : ("pin" as const),
            act: () => run("Could not pin the chat", () => list.setPinned(row.id, !row.pinned)),
          },
        ]),
    ...(list.canMove
      ? [
          {
            label: row.persistent ? PERSISTENT.toChats : PERSISTENT.toAgents,
            icon: row.persistent ? ("bubble.left" as const) : ("infinity" as const),
            act: () => run("Could not move the chat", () => list.move(row.id, !row.persistent)),
          },
        ]
      : []),
    ...(row.persistent && list.canToAll
      ? [
          {
            // (A sheet of iOS's own shows no other mark.)
            label: row.toAll ? `✓ ${PERSISTENT.mayToAll}` : PERSISTENT.mayToAll,
            icon: "megaphone" as const,
            act: () =>
              run("Could not change the setting", () => list.allowToAll(row.id, !row.toAll)),
          },
        ]
      : []),
    ...(row.requests === undefined
      ? []
      : [
          {
            label: `${row.requests ? "✓ " : ""}${PERSISTENT.takesRequests}`,
            icon: "lightbulb" as const,
            act: () =>
              run("Could not change the setting", () => list.takeRequests(row.id, !row.requests)),
          },
        ]),
    ...(wakeUps === null || row.file === null
      ? []
      : [{ label: WAKE_UPS.menu, icon: "alarm" as const, act: wakeUps }]),
    ...(row.file === null ? [] : list.going.programs(row.id)).map((to) => ({
      label: GO_ON.menu(to.name),
      icon: "arrow.turn.up.right" as const,
      act: () => list.going.ask(row.id, row.title, to),
    })),
    {
      label: "Rename",
      icon: "pencil",
      act: () =>
        Alert.prompt(
          "Rename",
          undefined,
          [
            { text: "Cancel", style: "cancel" },
            {
              text: "Rename",
              onPress: (typed: string | undefined) => {
                const name = (typed ?? "").trim();
                if (name !== "" && name !== row.title)
                  run("Could not rename the chat", () => list.rename(row.id, name));
              },
            },
          ],
          "plain-text",
          row.title,
        ),
    },
    ...(row.running
      ? [
          {
            label: "Stop chat",
            icon: "stop.circle" as const,
            act: () => {
              // A chat in the middle of a turn (or waiting, or paused) asks first: the stop ends that turn.
              if (row.mark === null) {
                run("Could not stop the chat", () => list.stop(row.id));
                return;
              }
              Alert.alert(
                "Stop this chat?",
                `"${row.title}" ends its current turn. The chat stays in the list.`,
                [
                  { text: "Cancel", style: "cancel" },
                  {
                    text: "Stop",
                    style: "destructive",
                    onPress: () => run("Could not stop the chat", () => list.stop(row.id)),
                  },
                ],
              );
            },
          },
        ]
      : []),
    {
      label: "Add to the to-do list",
      icon: "text.badge.plus",
      act: () => run("Could not add the chat", () => list.addTodo(row)),
    },
    ...(row.file === null
      ? []
      : [
          {
            label: "Delete…",
            icon: "trash" as const,
            destructive: true,
            act: () => confirmDelete(row, list, run, deleted),
          },
        ]),
  ];
}

/** Delete, after asking: the menus' last item, and a list row's swipe action. */
export function confirmDelete(
  row: ChatRow,
  list: ChatList,
  run: (what: string, action: () => Promise<void>) => void,
  deleted?: () => void,
): void {
  Alert.alert("Delete this chat?", row.title, [
    { text: "Cancel", style: "cancel" },
    {
      text: "Delete",
      style: "destructive",
      onPress: () =>
        run("Could not delete the chat", async () => {
          await list.remove(row);
          deleted?.();
        }),
    },
  ]);
}
