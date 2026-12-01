/**
 * One chat: its transcript in a native list that opens at its end, keeps the reader's place when older messages load
 * above, and follows new output only while the reader is at the end (FlashList's `maintainVisibleContentPosition`).
 */
import type { AppClient } from "@omp-app/client";
import { useHeaderHeight } from "@react-navigation/elements";
import { FlashList, type FlashListRef } from "@shopify/flash-list";
import * as Haptics from "expo-haptics";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import {
  buildRows,
  groupToolRuns,
  type TranscriptRow,
  toolResults,
  workingInGroup,
} from "../../ui/src/chat/rows";
import { Composer } from "./Composer";
import { type ChatTarget, NativeChat } from "./chat";
import { QuestionCard } from "./Questions";
import { RowView, SelectTextContext } from "./Rows";
import { colors } from "./theme";

/** Within a tenth of the screen of the end, new output keeps the end in view. */
const FOLLOW_WITHIN = 0.1;

export function ChatScreen({ client, target }: { client: AppClient; target: ChatTarget }) {
  const chat = useMemo(() => new NativeChat(client, target), [client, target]);
  const headerHeight = useHeaderHeight();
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

  const list = useRef<FlashListRef<TranscriptRow>>(null);
  // More than a screen above the end: the "jump to latest" button shows (as in the ChatGPT and Claude apps).
  const [away, setAway] = useState(false);
  const [selecting, setSelecting] = useState<string | null>(null);

  return (
    <SelectTextContext.Provider value={setSelecting}>
      {/* The list and the box move up with the keyboard; the box stays right above it. */}
      <KeyboardAvoidingView
        style={styles.screen}
        behavior="padding"
        keyboardVerticalOffset={headerHeight}
      >
        {problem !== null && rows.length === 0 ? (
          <View style={styles.center}>
            <Text style={styles.problem}>{problem}</Text>
          </View>
        ) : snapshot.phase === "connecting" && rows.length === 0 && target.kind === "existing" ? (
          <View style={styles.center}>
            <ActivityIndicator color={colors.muted} />
          </View>
        ) : (
          <View style={styles.listArea}>
            <FlashList<TranscriptRow>
              ref={list}
              data={rows}
              keyExtractor={(row) => row.key}
              getItemType={(row) => row.kind}
              renderItem={({ item }) => <RowView row={item} results={results} />}
              initialScrollIndex={rows.length > 0 ? rows.length - 1 : undefined}
              maintainVisibleContentPosition={{
                autoscrollToBottomThreshold: FOLLOW_WITHIN,
                animateAutoScrollToBottom: false,
                startRenderingFromBottom: true,
              }}
              onStartReached={() => void chat.loadOlder()}
              onScroll={({ nativeEvent }) => {
                const below =
                  nativeEvent.contentSize.height -
                  (nativeEvent.contentOffset.y + nativeEvent.layoutMeasurement.height);
                setAway(below > nativeEvent.layoutMeasurement.height);
              }}
              scrollEventThrottle={100}
              ListHeaderComponent={
                snapshot.olderLoad === "loading" ? (
                  <ActivityIndicator style={styles.older} color={colors.muted} />
                ) : snapshot.olderLoad === "failed" ? (
                  <Text style={[styles.problem, styles.older]}>Older messages did not load.</Text>
                ) : null
              }
              ListFooterComponent={<View style={styles.footer} />}
              keyboardDismissMode="interactive"
              keyboardShouldPersistTaps="handled"
            />
            {away ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Jump to latest"
                onPress={() => {
                  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  list.current?.scrollToEnd({ animated: true });
                }}
                style={styles.jump}
              >
                <Text style={styles.jumpLabel}>↓</Text>
              </Pressable>
            ) : null}
          </View>
        )}
        {snapshot.requests[0] === undefined ? null : (
          <QuestionCard key={snapshot.requests[0].id} chat={chat} request={snapshot.requests[0]} />
        )}
        <Composer chat={chat} working={snapshot.working} queue={snapshot.queue} />
      </KeyboardAvoidingView>
      {/* Select Text: the message in a sheet of its own, its text selectable by the system. */}
      <Modal
        visible={selecting !== null}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setSelecting(null)}
      >
        <View style={styles.sheet}>
          <Pressable
            accessibilityRole="button"
            onPress={() => setSelecting(null)}
            style={styles.sheetDone}
          >
            <Text style={styles.sheetDoneLabel}>Done</Text>
          </Pressable>
          <ScrollView contentContainerStyle={styles.sheetBody}>
            <Text selectable style={styles.sheetText}>
              {selecting ?? ""}
            </Text>
          </ScrollView>
        </View>
      </Modal>
    </SelectTextContext.Provider>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  listArea: { flex: 1 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  problem: { color: colors.danger, fontSize: 15, textAlign: "center" },
  older: { paddingVertical: 12 },
  footer: { height: 12 },
  jump: {
    position: "absolute",
    right: 16,
    bottom: 12,
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  jumpLabel: { color: colors.text, fontSize: 20 },
  sheet: { flex: 1, backgroundColor: colors.background },
  sheetDone: { alignSelf: "flex-end", padding: 16 },
  sheetDoneLabel: { color: colors.accent, fontSize: 17, fontWeight: "600" },
  sheetBody: { paddingHorizontal: 20, paddingBottom: 40 },
  sheetText: { color: colors.text, fontSize: 17, lineHeight: 25 },
});
