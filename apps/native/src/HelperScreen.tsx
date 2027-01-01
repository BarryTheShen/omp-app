/**
 * One of a chat's helpers (omp's subagents) as a screen of its own, as the web shows one in its chat's place: its chat's
 * name at the top, which leads back to that chat; its name and state, Stop while it works, its numbers and its brief;
 * its transcript from its own session file (`useAgentLog`: the newest part first, older ones as the reader scrolls up);
 * and the message box to write or speak to it, which wakes one that has finished.
 */
import type { AppClient } from "@omp-app/client";
import {
  asSentence,
  type FolderPath,
  type SessionFilePath,
  type ThreadId,
} from "@omp-app/contracts";
import { useNavigation } from "@react-navigation/native";
import { FlashList } from "@shopify/flash-list";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import Animated from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { unread as notRead } from "../../ui/src/agents/agentBox";
import { useAgentLog } from "../../ui/src/agents/agentLog";
import { agentRuns } from "../../ui/src/agents/agentOrder";
import type { KnownAgent } from "../../ui/src/agents/endedAgent";
import {
  modelOf,
  useBrief,
  useHelperNumbers,
  useModelName,
  withoutBrief,
} from "../../ui/src/agents/helperFacts";
import { helperName, STATE_WORDS, wakeWords } from "../../ui/src/agents/helpers";
import { agentBoxes, useAgentBox } from "../../ui/src/agents/useAgentBox";
import { type TranscriptRow, toolResults } from "../../ui/src/chat/rows";
import { transcriptOnly } from "../../ui/src/chat/store";
import { TranscriptRows } from "../../ui/src/chat/transcriptRows";
import { useLate } from "../../ui/src/late";
import { useWaitProbe } from "../../ui/src/perf/waits";
import { WholeEntryContext, WholeStepContext } from "../../ui/src/vendor/collab-web/lib/whole";
import type { ChatTarget, NativeChat } from "./chat";
import { useChatName } from "./chatName";
import { Icon } from "./chrome";
import { serverOrigin } from "./connection";
import { useChatOfHelper } from "./helperChat";
import { useChatPart, useWatched } from "./inView";
import { KeyboardKeyRoom } from "./KeyboardKey";
import { useKeyboardRoom } from "./keyboard";
import { useLatest } from "./latest";
import { MessageBox, type MessageBoxHandle } from "./MessageBox";
import { modelCache } from "./modelCache";
import { useTitleRoom } from "./panePlace";
import { Md, RowView } from "./Rows";
import { spokenAt } from "./spoken";
import { colors } from "./theme";
import { useToTop } from "./toTop";
import { useRecordingHere } from "./VoiceControls";

/** Nothing in its box stands for something else. */
const NO_LINKS = new Map<string, string>();

const say = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);

/** A helper as a screen opens it. */
export interface HelperPlace {
  readonly chat: ThreadId;
  readonly folder: FolderPath | null;
  /** Its chat's name and file where they are known: the chat need not be the one on the screen. */
  readonly title: string | null;
  readonly chatFile: SessionFilePath | null;
  readonly id: string;
  /** Its transcript, where what led here knew it: its log is read before its chat is open. */
  readonly file: SessionFilePath | null;
}

export function HelperScreen({
  client,
  helper: { chat: threadId, folder, title, chatFile, id, file },
  onChat,
}: {
  client: AppClient;
  /** The same for as long as the screen is there: another helper's is a new one (`key`). */
  helper: HelperPlace;
  /** To its chat. */
  onChat: () => void;
}) {
  const [target] = useState(
    (): ChatTarget => ({ kind: "existing", threadId, folder, sessionFile: chatFile }),
  );
  const { chat, problem: closed, retry } = useChatOfHelper(client, target);
  const agents = useChatPart(chat.store, (snapshot) => snapshot.agents);
  const unread = useChatPart(chat.store, (snapshot) => snapshot.agentsUnread);
  const live = useChatPart(chat.store, ({ phase }) => phase === "live");
  useChatHeader(useChatName(chat, target, title, live), onChat);
  const agent = agents.find((each) => each.id === id);
  // An old one is not among the newest, which come with the chat.
  const missing = agent === undefined && unread !== null;
  useEffect(() => {
    if (missing) chat.readAllAgents();
  }, [missing, chat]);
  const running = agent !== undefined && agentRuns(agent);
  // Not looked at, it is not read on; shown again, it is read at once.
  const watched = useWatched();
  useWaitProbe(
    client,
    "agent: its chat",
    watched && agent === undefined && !missing && closed === null,
    "agents",
  );
  const from = agent?.sessionFile ?? file ?? undefined;
  const log = useAgentLog(client, from, running && watched);
  const { entries, error, hasOlder, olderLoad } = log;
  const [transcript] = useState(() => new TranscriptRows());
  const snapshot = useMemo(
    () =>
      transcriptOnly(hasOlder ? entries : withoutBrief(entries), running, { hasOlder, olderLoad }),
    [entries, running, hasOlder, olderLoad],
  );
  const rows = useMemo(() => transcript.update(snapshot, true), [snapshot, transcript]);
  const results = useMemo(() => toolResults(snapshot.entries, snapshot.jobs), [snapshot]);
  const boxKey = `${threadId}:${id}`;
  const { draft, going, problem, taken } = useAgentBox(boxKey);
  const room = useKeyboardRoom(useSafeAreaInsets().bottom, 0);
  const atTop = useToTop();
  const box = useRef<MessageBoxHandle>(null);
  const voiceKey = () => `agent:${boxKey}`;
  const name = helperName(id, agents);
  const recording = useRecordingHere(client, { key: voiceKey, title: name });
  // On this screen still, what was said goes in at the caret; else after what is kept of the box.
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  const spoken = (words: string, andSend: boolean) => {
    if (here.current && box.current !== null) {
      box.current.hear(words, andSend);
      return;
    }
    const { draft: held } = agentBoxes.of(boxKey);
    agentBoxes.change(boxKey, { draft: spokenAt(held, held.length, words).text });
    if (andSend)
      Alert.alert(
        "Could not send",
        `You left ${name} before the recording was transcribed. The text is in the message box there.`,
      );
  };
  const waits = running ? notRead(taken, entries) : [];
  const wakes = chat.wakesSubagents;
  return (
    <Animated.View style={[styles.view, room.screenStyle]}>
      <View style={styles.body}>
        <View style={styles.titleRow}>
          <Text style={styles.name} numberOfLines={2} accessibilityRole="header">
            {name}
          </Text>
          {running ? <Stop chat={chat} id={id} boxKey={boxKey} /> : null}
        </View>
        {agent === undefined ? null : (
          <Facts chat={chat} agent={agent} model={modelOf(agent, entries)} />
        )}
        {from === undefined ? null : (
          <Brief
            key={from}
            client={client}
            file={from}
            start={log.loaded && !hasOlder ? entries : null}
            line={agent?.assignment ?? agent?.task}
          />
        )}
        <View style={styles.log}>
          {from === undefined ? (
            missing && unread === 0 ? (
              <Text style={styles.muted}>This subagent is no longer available.</Text>
            ) : agent !== undefined ? (
              <Text style={styles.muted}>No output yet.</Text>
            ) : closed === null ? (
              <Loading />
            ) : null
          ) : !log.loaded && error === null ? (
            <Loading />
          ) : (
            <WholeStepContext.Provider value={log.wholeStep}>
              <WholeEntryContext.Provider value={log.wholeEntry}>
                <FlashList<TranscriptRow>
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
                  ListFooterComponent={<KeyboardKeyRoom />}
                  ListEmptyComponent={
                    running ? null : <Text style={styles.nothing}>No output.</Text>
                  }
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
            <Text style={styles.problem}>Could not load the transcript. {asSentence(error)}</Text>
          )}
        </View>
        {closed === null ? null : (
          <Pressable accessibilityRole="button" onPress={retry} hitSlop={8}>
            <Text style={styles.problem}>
              Could not open the chat. {asSentence(closed)}{" "}
              <Text style={styles.again}>Try again</Text>
            </Text>
          </Pressable>
        )}
        {problem === null ? null : <Text style={styles.problem}>{problem}</Text>}
        {going.length === 0 ? null : <Going key={going.length} />}
        {waits.length === 0 ? null : (
          <Text style={styles.muted} numberOfLines={3}>
            Queued for the next step: {waits.join("\n")}
          </Text>
        )}
      </View>
      {/* Words that did not go stay in reach when it has ended by then, and so does a recording. */}
      {agent !== undefined && (running || wakes || draft !== "" || recording) ? (
        <MessageBox
          key={boxKey}
          ref={box}
          client={client}
          kind="agent"
          voiceKey={voiceKey}
          title={name}
          text={draft}
          onText={(draft) => agentBoxes.change(boxKey, { draft })}
          links={NO_LINKS}
          menuOf={null}
          place={null}
          label={`Message ${name}`}
          placeholder={running ? `Message ${name}…` : wakeWords(agent.status)}
          testID="agent-message"
          onSend={({ typed }) => {
            agentBoxes.change(boxKey, { draft: typed });
            void agentBoxes.send(
              boxKey,
              (message) =>
                running ? chat.steerSubagent(id, message) : chat.wakeSubagent(id, message),
              running ? entries : undefined,
            );
          }}
          onSpoken={spoken}
        />
      ) : null}
    </Animated.View>
  );
}

/** Its chat's name in the screen's title: a tap leads to that chat, as a swipe back does only where it was under it. */
function useChatHeader(chatName: string, onChat: () => void): void {
  const navigation = useNavigation();
  const toChat = useLatest(onChat);
  const maxWidth = useTitleRoom();
  useLayoutEffect(() => {
    navigation.setOptions({
      headerTitle: () => (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Back to ${chatName}`}
          onPress={toChat}
          hitSlop={8}
          style={({ pressed }) => [styles.chat, { maxWidth }, pressed && styles.pressed]}
        >
          <Icon name="bubble.left" size={13} color={colors.accent} />
          <Text style={styles.chatName} numberOfLines={1} maxFontSizeMultiplier={1.3}>
            {chatName}
          </Text>
        </Pressable>
      ),
    });
  }, [navigation, chatName, toChat, maxWidth]);
}

/** Between two facts: it stays with the one before it, so that no line begins with it. */
const DOT = "\u00a0· ";

/** Its state and numbers on a line or two: "Working · 12 min · 31 tools · 48k tokens · $0.21 · Sonnet 5 · high". */
function Facts({
  chat,
  agent,
  model,
}: {
  chat: NativeChat;
  agent: KnownAgent;
  model: string | null;
}) {
  const numbers = useHelperNumbers(agent);
  return (
    <Text style={styles.stats}>
      <Text
        style={
          agentRuns(agent) ? styles.working : agent.status === "failed" ? styles.failed : undefined
        }
      >
        {STATE_WORDS[agent.status]}
      </Text>
      {numbers.map((each) => `${DOT}${each}`).join("")}
      {model === null ? null : <ModelName chat={chat} resolved={model} />}
    </Text>
  );
}

function ModelName({ chat, resolved }: { chat: NativeChat; resolved: string }) {
  // The names kept on the phone; else the chat's own answer.
  const [known] = useState(() => ({
    models: async () =>
      modelCache(serverOrigin()).menu()?.models ?? (await chat.modelMenu()).models,
  }));
  return `${DOT}${useModelName(known, resolved)}`;
}

function Stop({ chat, id, boxKey }: { chat: NativeChat; id: string; boxKey: string }) {
  const [going, setGoing] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      disabled={going}
      onPress={() => {
        setGoing(true);
        agentBoxes.change(boxKey, { problem: null });
        chat
          .cancelSubagent(id)
          .catch((failure: unknown) =>
            agentBoxes.change(boxKey, {
              problem: `Could not stop the subagent. ${asSentence(say(failure))}`,
            }),
          )
          .finally(() => setGoing(false));
      }}
      hitSlop={6}
      style={({ pressed }) => [styles.stop, pressed && styles.pressed]}
    >
      <Text style={styles.stopText}>{going ? "Stopping…" : "Stop"}</Text>
    </Pressable>
  );
}

/** What it was told: its first line, and the whole of it at a tap. */
function Brief(props: {
  client: AppClient;
  file: string;
  start: Parameters<typeof useBrief>[2];
  line: string | undefined;
}) {
  const { open, toggle, words } = useBrief(props.client, props.file, props.start, props.line);
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Instructions"
        accessibilityState={{ expanded: open }}
        onPress={toggle}
        style={({ pressed }) => [styles.brief, pressed && styles.pressed]}
      >
        <Icon name={open ? "chevron.down" : "chevron.right"} size={10} color={colors.muted} />
        <Text style={styles.briefTitle}>Instructions</Text>
        {open ? null : (
          <Text style={styles.briefLine} numberOfLines={1}>
            {words}
          </Text>
        )}
      </Pressable>
      {open ? (
        <ScrollView
          automaticallyAdjustsScrollIndicatorInsets={false}
          style={styles.briefWhole}
          contentContainerStyle={styles.briefBody}
        >
          <Md text={words} selectable />
        </ScrollView>
      ) : null}
    </View>
  );
}

function Loading() {
  return (
    <ActivityIndicator style={styles.wait} color={colors.muted} accessibilityLabel="Loading" />
  );
}

function Going() {
  return useLate() ? <Text style={styles.stats}>Sending…</Text> : null;
}

const styles = StyleSheet.create({
  view: { flex: 1 },
  body: { flex: 1, paddingHorizontal: 16, paddingTop: 6, gap: 4 },
  chat: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44 },
  chatName: { flexShrink: 1, color: colors.accent, fontSize: 16, fontWeight: "600" },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 36 },
  name: { flex: 1, color: colors.text, fontSize: 17, fontWeight: "600" },
  stop: {
    minHeight: 32,
    justifyContent: "center",
    paddingHorizontal: 14,
    borderRadius: 10,
    backgroundColor: "rgba(229,118,107,0.18)",
  },
  stopText: { color: colors.danger, fontSize: 14, fontWeight: "600" },
  pressed: { opacity: 0.7 },
  stats: { color: colors.muted, fontSize: 13, fontVariant: ["tabular-nums"] },
  working: { color: colors.text },
  failed: { color: colors.danger },
  brief: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44 },
  briefTitle: { color: colors.text, fontSize: 13, fontWeight: "600" },
  briefLine: { flex: 1, color: colors.muted, fontSize: 13 },
  briefWhole: { maxHeight: 260, flexGrow: 0 },
  briefBody: { paddingBottom: 10 },
  // With the keyboard up on a small phone the log gives way, not the box.
  log: { flex: 1, minHeight: 0, overflow: "hidden" },
  wait: { paddingVertical: 12 },
  earlier: { color: colors.accent, fontSize: 14, paddingVertical: 10, textAlign: "center" },
  muted: { color: colors.muted, fontSize: 14, paddingVertical: 8 },
  nothing: { color: colors.muted, fontSize: 14, paddingVertical: 24, textAlign: "center" },
  problem: { color: colors.danger, fontSize: 13 },
  again: { color: colors.accent },
});
