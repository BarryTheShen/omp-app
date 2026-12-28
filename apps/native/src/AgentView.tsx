/**
 * One subagent, as the omp app's Agent Hub shows it: its name and state, Kill while it runs, its numbers (tokens, how
 * full its context is, cost, tools, time), its transcript from its own session file (`useAgentLog`: the newest part
 * first, older ones as the reader scrolls up), and the message box to write or speak to it while it runs.
 */
import type { SubagentSnapshot } from "@omp-app/contracts/chat-host";
import { FlashList } from "@shopify/flash-list";
import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from "react-native";
import Animated from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { agentBoxes, useAgentBox } from "../../ui/src/agents/agentBox";
import { useAgentLog } from "../../ui/src/agents/agentLog";
import { agentRuns } from "../../ui/src/agents/agentOrder";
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
import { MessageBox, type MessageBoxHandle } from "./MessageBox";
import { RowView } from "./Rows";
import { PanelScroll } from "./sideSwipeScroll";
import { spokenAt } from "./spoken";
import { colors } from "./theme";
import { useToTop } from "./toTop";
import { useRecordingHere } from "./VoiceControls";

/** Nothing in its box stands for something else. */
const NO_LINKS = new Map<string, string>();

const say = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);

export const agentName = (agent: SubagentSnapshot): string => agent.description ?? agent.id;

export function AgentView({
  chat,
  agent,
  onBack,
}: {
  chat: NativeChat;
  agent: SubagentSnapshot;
  onBack: () => void;
}) {
  const running = agentRuns(agent);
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
  const atTop = useToTop();
  // The panel ends above the home indicator: that is the room below it until it is measured.
  const room = useRoomBelow(insets.bottom);
  const keyboardRoom = useKeyboardRoom(insets.bottom, 0, room.below);
  const p = agent.progress;
  const contextPercent =
    p?.contextTokens !== undefined && p.contextWindow
      ? Math.min(100, (p.contextTokens / p.contextWindow) * 100)
      : null;
  const box = useRef<MessageBoxHandle>(null);
  const voiceKey = () => `agent:${boxKey}`;
  const name = agentName(agent);
  const recording = useRecordingHere(chat.client, { key: voiceKey, title: name });
  // Under this view still (the same agent, not left), what was said goes in at the caret; else after what is kept of it.
  const here = useRef<string | null>(null);
  useEffect(() => {
    here.current = boxKey;
    return () => {
      here.current = null;
    };
  }, [boxKey]);
  const spoken = (words: string, andSend: boolean) => {
    if (here.current === boxKey && box.current !== null) {
      box.current.hear(words, andSend);
      return;
    }
    const { draft: held } = agentBoxes.of(boxKey);
    agentBoxes.change(boxKey, { draft: spokenAt(held, held.length, words).text });
    if (andSend)
      Alert.alert(
        "Not sent",
        `You left ${name} before the recording was written out. Its words are in the box there.`,
      );
  };
  return (
    <Animated.View
      ref={room.ref}
      onLayout={room.onLayout}
      style={[styles.view, keyboardRoom.screenStyle]}
      accessibilityLabel={name}
    >
      <View style={styles.body}>
        <View style={styles.head}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Subagents"
            onPress={onBack}
            hitSlop={10}
          >
            <View style={styles.back}>
              <Icon name="chevron.left" size={14} color={colors.accent} />
              <Text style={styles.backText}>Subagents</Text>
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
            {name}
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
                  renderScrollComponent={PanelScroll}
                  automaticallyAdjustsScrollIndicatorInsets={false}
                  scrollsToTop={atTop}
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
      </View>
      {/* Words that did not go stay in reach when the agent has ended by then, and so does a recording. */}
      {running || draft !== "" || recording ? (
        <MessageBox
          key={boxKey}
          ref={box}
          client={chat.client}
          kind="agent"
          voiceKey={voiceKey}
          title={name}
          text={draft}
          onText={(draft) => agentBoxes.change(boxKey, { draft })}
          links={NO_LINKS}
          menuOf={null}
          place={null}
          below={room.below}
          label={`Message ${name}`}
          placeholder={`Message ${name}…`}
          testID="agent-message"
          onSend={({ typed }) => {
            agentBoxes.change(boxKey, { draft: typed });
            void agentBoxes.send(boxKey, (message) => chat.steerSubagent(agent.id, message));
          }}
          onSpoken={spoken}
        />
      ) : null}
    </Animated.View>
  );
}

function Going() {
  return useLate() ? <Text style={styles.stats}>Sending…</Text> : null;
}

const styles = StyleSheet.create({
  view: { flex: 1 },
  body: { flex: 1, paddingHorizontal: 16, paddingTop: 6, gap: 6 },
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
  // With the keyboard up on a small phone the log gives way, not the box.
  log: { flex: 1, minHeight: 0, overflow: "hidden" },
  wait: { paddingVertical: 12 },
  earlier: { color: colors.accent, fontSize: 14, paddingVertical: 10, textAlign: "center" },
  muted: { color: colors.muted, fontSize: 14, paddingVertical: 8 },
  problem: { color: colors.danger, fontSize: 13 },
});
