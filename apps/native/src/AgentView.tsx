/**
 * One subagent, as the omp app's Agent Hub shows it: its name and state, Kill while it runs, its numbers (tokens, how
 * full its context is, cost, tools, time), its transcript from its own session file (`useAgentLog`: the newest part
 * first, older ones as the reader scrolls up), and a box to message it while it runs.
 */
import type { SubagentSnapshot } from "@omp-app/contracts/chat-host";
import { FlashList } from "@shopify/flash-list";
import { useMemo, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import Animated from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { agentBoxes, useAgentBox } from "../../ui/src/agents/agentBox";
import { useAgentLog } from "../../ui/src/agents/agentLog";
import { type TranscriptRow, toolResults } from "../../ui/src/chat/rows";
import { transcriptOnly } from "../../ui/src/chat/store";
import { TranscriptRows } from "../../ui/src/chat/transcriptRows";
import { useLate } from "../../ui/src/late";
import { fmtCost, fmtDuration, fmtTokens } from "../../ui/src/vendor/collab-web/lib/format";
import { WholeEntryContext, WholeStepContext } from "../../ui/src/vendor/collab-web/lib/whole";
import type { NativeChat } from "./chat";
import { Icon } from "./chrome";
import { useWatched } from "./inView";
import { useKeyboardRoom, useRoomBelow } from "./keyboard";
import { RowView } from "./Rows";
import { colors } from "./theme";

const say = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);

export const agentName = (agent: SubagentSnapshot): string => agent.description ?? agent.id;

export const isRunning = (agent: SubagentSnapshot): boolean =>
  agent.status === "running" || agent.status === "pending";

export function AgentView({
  chat,
  agent,
  onBack,
}: {
  chat: NativeChat;
  agent: SubagentSnapshot;
  onBack: () => void;
}) {
  const running = isRunning(agent);
  // Not looked at, it is not read on; shown again, it is read at once.
  const watched = useWatched();
  const log = useAgentLog(chat.client, agent.sessionFile, running && watched);
  const { entries, error, hasOlder, olderLoad } = log;
  const [transcript] = useState(() => new TranscriptRows());
  const snapshot = useMemo(
    () => transcriptOnly(entries, running, { hasOlder, olderLoad }),
    [entries, running, hasOlder, olderLoad],
  );
  const rows = useMemo(() => transcript.update(snapshot, true), [snapshot, transcript]);
  const results = useMemo(() => toolResults(snapshot.entries, snapshot.jobs), [snapshot]);
  const boxKey = `${chat.threadId}:${agent.id}`;
  const { draft, going, problem } = useAgentBox(boxKey);
  const setProblem = (problem: string | null) => agentBoxes.change(boxKey, { problem });
  const insets = useSafeAreaInsets();
  // The panel ends above the home indicator: that is the room below it until it is measured.
  const room = useRoomBelow(insets.bottom);
  const keyboardRoom = useKeyboardRoom(insets.bottom, 4, room.below);
  const p = agent.progress;
  const contextPercent =
    p?.contextTokens !== undefined && p.contextWindow
      ? Math.min(100, (p.contextTokens / p.contextWindow) * 100)
      : null;
  const send = () =>
    void agentBoxes.send(boxKey, (message) => chat.steerSubagent(agent.id, message));
  return (
    <Animated.View
      ref={room.ref}
      onLayout={room.onLayout}
      style={[styles.view, keyboardRoom.screenStyle]}
      accessibilityLabel={agentName(agent)}
    >
      <View style={styles.head}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Agents"
          onPress={onBack}
          hitSlop={10}
        >
          <View style={styles.back}>
            <Icon name="chevron.left" size={14} color={colors.accent} />
            <Text style={styles.backText}>Agents</Text>
          </View>
        </Pressable>
        <View style={styles.grow} />
        {running ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              setProblem(null);
              chat
                .cancelSubagent(agent.id)
                .catch((failure: unknown) => setProblem(`Could not stop it: ${say(failure)}`));
            }}
            style={({ pressed }) => [styles.kill, pressed && styles.pressed]}
          >
            <Text style={styles.killText}>Kill</Text>
          </Pressable>
        ) : null}
      </View>
      <View style={styles.titleRow}>
        <Text style={styles.name} numberOfLines={2}>
          {agentName(agent)}
        </Text>
        <Text style={styles.status}>{agent.status}</Text>
      </View>
      {p === undefined ? null : (
        <Text style={styles.stats}>
          {fmtTokens(p.tokens)} tok
          {contextPercent === null ? "" : ` · ctx ${Math.round(contextPercent)}%`} ·{" "}
          {fmtCost(p.cost)} · {p.toolCount} tools · {fmtDuration(p.durationMs)}
          {p.resolvedModel === undefined ? "" : ` · ${p.resolvedModel}`}
        </Text>
      )}
      <View style={styles.log}>
        {agent.sessionFile === undefined ? (
          <Text style={styles.muted}>No transcript yet</Text>
        ) : !log.loaded && error === null ? (
          <ActivityIndicator
            style={styles.wait}
            color={colors.muted}
            accessibilityLabel="Loading"
          />
        ) : (
          <WholeStepContext.Provider value={log.wholeStep}>
            <WholeEntryContext.Provider value={log.wholeEntry}>
              <FlashList<TranscriptRow>
                automaticallyAdjustsScrollIndicatorInsets={false}
                data={rows}
                keyExtractor={(row) => row.key}
                getItemType={(row) => row.kind}
                renderItem={({ item }) => <RowView row={item} results={results} />}
                maintainVisibleContentPosition={{
                  autoscrollToBottomThreshold: 0.1,
                  startRenderingFromBottom: true,
                }}
                onStartReached={() => {
                  if (olderLoad === "idle") log.loadOlder();
                }}
                onStartReachedThreshold={2}
                ListHeaderComponent={
                  !hasOlder ? null : olderLoad === "loading" ? (
                    <ActivityIndicator style={styles.wait} color={colors.muted} />
                  ) : (
                    // A scroll near the top loads them too; a log too short to scroll needs the tap.
                    <Pressable accessibilityRole="button" onPress={log.loadOlder} hitSlop={8}>
                      <Text style={styles.earlier}>
                        {olderLoad === "failed"
                          ? "Could not load earlier steps. Try again"
                          : "Earlier steps"}
                      </Text>
                    </Pressable>
                  )
                }
              />
            </WholeEntryContext.Provider>
          </WholeStepContext.Provider>
        )}
        {error === null ? null : (
          <Text style={styles.problem}>Its transcript could not be read: {error}</Text>
        )}
      </View>
      {problem === null ? null : <Text style={styles.problem}>{problem}</Text>}
      {going.length === 0 ? null : <Going key={going.length} />}
      {/* Words that did not go stay in reach when the agent has ended by then. */}
      {running || draft !== "" ? (
        <Animated.View style={keyboardRoom.homeStyle}>
          <View style={styles.box}>
            <TextInput
              style={styles.input}
              value={draft}
              onChangeText={(draft) => agentBoxes.change(boxKey, { draft })}
              placeholder={`Message ${agentName(agent)}…`}
              placeholderTextColor={colors.muted}
              accessibilityLabel={`Message ${agentName(agent)}`}
              returnKeyType="send"
              onSubmitEditing={send}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Send"
              disabled={draft.trim() === ""}
              onPress={send}
              hitSlop={8}
              style={[styles.sendButton, draft.trim() === "" && styles.off]}
            >
              <Icon name="arrow.up" size={14} color={colors.onAccent} />
            </Pressable>
          </View>
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}

function Going() {
  return useLate() ? <Text style={styles.stats}>Sending…</Text> : null;
}

const styles = StyleSheet.create({
  view: { flex: 1, paddingHorizontal: 16, paddingTop: 6, gap: 6 },
  head: { flexDirection: "row", alignItems: "center", minHeight: 36 },
  back: { flexDirection: "row", alignItems: "center", gap: 4 },
  backText: { color: colors.accent, fontSize: 16 },
  grow: { flex: 1 },
  kill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: "rgba(229,118,107,0.18)",
  },
  killText: { color: colors.danger, fontSize: 14, fontWeight: "600" },
  pressed: { opacity: 0.7 },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  name: { flex: 1, color: colors.text, fontSize: 17, fontWeight: "600" },
  status: { color: colors.muted, fontSize: 13 },
  stats: { color: colors.muted, fontSize: 13, fontVariant: ["tabular-nums"] },
  log: { flex: 1, minHeight: 200 },
  wait: { paddingVertical: 12 },
  earlier: { color: colors.accent, fontSize: 14, paddingVertical: 10, textAlign: "center" },
  muted: { color: colors.muted, fontSize: 14, paddingVertical: 8 },
  problem: { color: colors.danger, fontSize: 13 },
  box: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingLeft: 14,
    paddingRight: 6,
    minHeight: 44,
    borderRadius: 22,
    backgroundColor: colors.surface,
  },
  input: { flex: 1, color: colors.text, fontSize: 16 },
  sendButton: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.accent,
  },
  off: { opacity: 0.4 },
});
