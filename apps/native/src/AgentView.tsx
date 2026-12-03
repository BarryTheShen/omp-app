/**
 * One subagent, as the omp app's Agent Hub shows it: its name and state, Kill while it runs, its numbers (tokens, how
 * full its context is, cost, tools, time), its transcript read from its own session file (again every 1.2 s while it
 * runs, a page at a time), and a box to message it while it runs.
 */
import type { SessionEntry } from "@oh-my-pi/pi-wire";
import type { SubagentSnapshot } from "@omp-app/contracts/chat-host";
import { FlashList } from "@shopify/flash-list";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import {
  buildRows,
  groupToolRuns,
  type TranscriptRow,
  toolResults,
  workingInGroup,
} from "../../ui/src/chat/rows";
import { transcriptOnly } from "../../ui/src/chat/store";
import { fmtCost, fmtDuration, fmtTokens } from "../../ui/src/vendor/collab-web/lib/format";
import type { NativeChat } from "./chat";
import { Icon } from "./chrome";
import { RowView } from "./Rows";
import { colors } from "./theme";

const POLL_MS = 1200;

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
  const { entries, error } = useAgentTranscript(chat, agent.sessionFile, running);
  const groupKeys = useRef(new Map<string, string>()).current;
  // The whole transcript is read from its start (`useAgentTranscript`): nothing older is left to load.
  const snapshot = useMemo(
    () => transcriptOnly(entries, running, { hasOlder: false, olderLoad: "idle" }),
    [entries, running],
  );
  const rows = useMemo(
    () => workingInGroup(groupToolRuns(buildRows(snapshot), groupKeys)),
    [snapshot, groupKeys],
  );
  const results = useMemo(() => toolResults(snapshot.entries, snapshot.jobs), [snapshot]);
  const [draft, setDraft] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const p = agent.progress;
  const contextPercent =
    p?.contextTokens !== undefined && p.contextWindow
      ? Math.min(100, (p.contextTokens / p.contextWindow) * 100)
      : null;
  const send = () => {
    const message = draft.trim();
    if (message === "") return;
    setProblem(null);
    chat.steerSubagent(agent.id, message).then(
      () => setDraft(""),
      (failure: unknown) => setProblem(`Not sent: ${say(failure)}`),
    );
  };
  return (
    <View style={styles.view} accessibilityLabel={agentName(agent)}>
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
        ) : (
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
          />
        )}
        {error === null ? null : (
          <Text style={styles.problem}>Its transcript could not be read: {error}</Text>
        )}
      </View>
      {problem === null ? null : <Text style={styles.problem}>{problem}</Text>}
      {running ? (
        <View style={styles.box}>
          <TextInput
            style={styles.input}
            value={draft}
            onChangeText={setDraft}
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
      ) : null}
    </View>
  );
}

/** The subagent's transcript, read a page at a time from its file; again every 1.2 s while it runs. */
function useAgentTranscript(
  chat: NativeChat,
  file: string | undefined,
  running: boolean,
): { readonly entries: readonly SessionEntry[]; readonly error: string | null } {
  const [entries, setEntries] = useState<readonly SessionEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const read = useRef({ nextByte: 0, entries: [] as readonly SessionEntry[] });
  useEffect(() => {
    if (file === undefined) return;
    let stopped = false;
    let reading = false;
    const poll = async (): Promise<void> => {
      if (reading) return;
      reading = true;
      try {
        for (;;) {
          const next = await chat.agentTranscript(file, read.current.nextByte);
          if (stopped) return;
          const fresh = next.entries as unknown as readonly SessionEntry[];
          const before = next.reset ? [] : read.current.entries;
          read.current = { nextByte: next.nextByte, entries: [...before, ...fresh] };
          if (next.reset || fresh.length > 0) setEntries(read.current.entries);
          setError(null);
          // A long transcript comes in pages: the last one brings no more bytes.
          if (next.nextByte <= next.fromByte) break;
        }
      } catch (failure) {
        if (!stopped) setError(say(failure));
      } finally {
        reading = false;
      }
    };
    void poll();
    if (!running)
      return () => {
        stopped = true;
      };
    const timer = setInterval(() => void poll(), POLL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [chat, file, running]);
  return { entries, error };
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
  muted: { color: colors.muted, fontSize: 14, paddingVertical: 8 },
  problem: { color: colors.danger, fontSize: 13 },
  box: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 24,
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
