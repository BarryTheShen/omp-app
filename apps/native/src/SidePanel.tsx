/**
 * The side panel of a wide window: the details of the chat in front (`DetailsPanel`, the same the phone slides in over
 * the chat) as a column at the right, beside the chats. It changes to another chat's as that one comes to the front, on
 * the tab it shows.
 */
import type { AppClient } from "@omp-app/client";
import type {
  FolderPath,
  ThreadId,
  WorkspaceRelativePath,
  WorkThreadSummary,
} from "@omp-app/contracts";
import { type ComponentProps, useMemo, useSyncExternalStore } from "react";
import { StyleSheet, View } from "react-native";
import type { NativeChat } from "./chat";
import type { OpenAsks } from "./chatAsks";
import { DetailsPanel } from "./DetailsPanel";
import { useFocusedChat } from "./focusedChat";
import { useChatPart } from "./inView";
import { KeyboardArea } from "./KeyboardArea";
import type { DetailsTab } from "./panelTabs";
import { type PanePlace, PanePlaceContext } from "./panePlace";
import { colors } from "./theme";

/** A key for each chat: the panel of another chat starts afresh (its agent, its folder), as each chat's own does. */
const keys = new WeakMap<NativeChat, string>();
let made = 0;
function keyOf(chat: NativeChat): string {
  let key = keys.get(chat);
  if (key === undefined) {
    key = `chat-${++made}`;
    keys.set(chat, key);
  }
  return key;
}

/** The chat's details; a new chat gets its id while they are open. */
function ChatDetails({
  chat,
  ...panel
}: Omit<ComponentProps<typeof DetailsPanel>, "threadId" | "folder">) {
  const threadId = useChatPart(chat.store, () => chat.threadId);
  const folder = useSyncExternalStore(chat.onFolder, () => chat.folder);
  return <DetailsPanel {...panel} chat={chat} threadId={threadId} folder={folder} />;
}

export function SidePanel({
  client,
  left,
  width,
  tab,
  onTab,
  onClose,
  onOpenThread,
  onAsks,
  onOpenFile,
  onOpenWide,
  onOpenChat,
  agentAsk,
  hidden,
}: {
  client: AppClient;
  /** Its place in the window. */
  left: number;
  width: number;
  tab: DetailsTab;
  onTab: (tab: DetailsTab) => void;
  onClose: () => void;
  onOpenThread: (thread: WorkThreadSummary) => void;
  onAsks: OpenAsks;
  onOpenFile: (folder: FolderPath, path: WorkspaceRelativePath) => void;
  /** A file over the whole window. */
  onOpenWide: (folder: FolderPath, path: WorkspaceRelativePath) => void;
  onOpenChat: (threadId: ThreadId) => void;
  agentAsk: { readonly id: string; readonly at: number } | null;
  /** Something lies over it. */
  hidden: boolean;
}) {
  const chat = useFocusedChat();
  const place = useMemo((): PanePlace => ({ left, width }), [left, width]);
  return (
    <KeyboardArea name="side panel" alone={false} hidden={hidden} style={[styles.panel, { width }]}>
      <PanePlaceContext.Provider value={place}>
        {chat === null ? (
          <View style={styles.fill} />
        ) : (
          <ChatDetails
            key={keyOf(chat)}
            client={client}
            chat={chat}
            tab={tab}
            onTab={onTab}
            onClose={onClose}
            onOpenThread={onOpenThread}
            onAsks={onAsks}
            onOpenFile={onOpenFile}
            onOpenWide={onOpenWide}
            onOpenChat={onOpenChat}
            agentAsk={agentAsk}
          />
        )}
      </PanePlaceContext.Provider>
    </KeyboardArea>
  );
}

const styles = StyleSheet.create({
  panel: {
    backgroundColor: colors.background,
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderLeftColor: colors.border,
  },
  fill: { flex: 1 },
});
