/**
 * One chat: its transcript in a native list that opens at its end, keeps the reader's place when older messages load
 * above, and follows new output only while the reader is at the end (FlashList's `maintainVisibleContentPosition`).
 */
import type { AppClient } from "@omp-app/client";
import type { ThreadId } from "@omp-app/contracts";
import { FlashList } from "@shopify/flash-list";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import {
  buildRows,
  groupToolRuns,
  type TranscriptRow,
  toolResults,
  workingInGroup,
} from "../../ui/src/chat/rows";
import { NativeChat } from "./chat";
import { RowView } from "./Rows";
import { colors } from "./theme";

/** Within a tenth of the screen of the end, new output keeps the end in view. */
const FOLLOW_WITHIN = 0.1;

export function ChatScreen({ client, threadId }: { client: AppClient; threadId: ThreadId }) {
  const chat = useMemo(() => new NativeChat(client, threadId), [client, threadId]);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    chat.open().catch((error: unknown) => {
      setProblem(error instanceof Error ? error.message : String(error));
    });
    return () => {
      void chat.dispose();
    };
  }, [chat]);

  const snapshot = useSyncExternalStore(chat.store.subscribe, chat.store.getSnapshot);
  // A group keeps the key it was first drawn under while it grows (rows.ts `groupToolRuns`).
  const groupKeys = useRef(new Map<string, string>()).current;
  const rows = useMemo(
    () => workingInGroup(groupToolRuns(buildRows(snapshot), groupKeys)),
    [snapshot, groupKeys],
  );
  const results = useMemo(
    () => toolResults(snapshot.entries, snapshot.jobs),
    [snapshot.entries, snapshot.jobs],
  );

  if (problem !== null && rows.length === 0)
    return (
      <View style={styles.center}>
        <Text style={styles.problem}>{problem}</Text>
      </View>
    );
  if (snapshot.phase === "connecting" && rows.length === 0)
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.muted} />
      </View>
    );

  return (
    <FlashList<TranscriptRow>
      data={rows}
      keyExtractor={(row) => row.key}
      getItemType={(row) => row.kind}
      renderItem={({ item }) => <RowView row={item} results={results} />}
      contentInsetAdjustmentBehavior="automatic"
      initialScrollIndex={rows.length > 0 ? rows.length - 1 : undefined}
      maintainVisibleContentPosition={{
        autoscrollToBottomThreshold: FOLLOW_WITHIN,
        animateAutoScrollToBottom: false,
        startRenderingFromBottom: true,
      }}
      onStartReached={() => void chat.loadOlder()}
      ListHeaderComponent={
        snapshot.olderLoad === "loading" ? (
          <ActivityIndicator style={styles.older} color={colors.muted} />
        ) : snapshot.olderLoad === "failed" ? (
          <Text style={[styles.problem, styles.older]}>Older messages did not load.</Text>
        ) : null
      }
      ListFooterComponent={<View style={styles.footer} />}
      keyboardDismissMode="interactive"
    />
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  problem: { color: colors.danger, fontSize: 15, textAlign: "center" },
  older: { paddingVertical: 12 },
  footer: { height: 12 },
});
