import { memo, useContext, useEffect, useMemo, useState } from "react";
import {
  Alert,
  Pressable,
  StyleSheet,
  Text,
  type TextStyle,
  useWindowDimensions,
  View,
} from "react-native";
import { agentRuns } from "../../ui/src/agents/agentOrder";
import { agentsSaid } from "../../ui/src/agents/agentsSaid";
import { pauseClock } from "../../ui/src/chat/pauseClock";
import type { ChatSnapshot } from "../../ui/src/chat/store";
import { heldUntil, holdReason } from "../../ui/src/chat/usagePause";
import { answerWords } from "../../ui/src/panels/workbench/questionTypes";
import { currentTask, finished, namedTodos } from "../../ui/src/todos/progress";
import type { NativeChat } from "./chat";
import { useAsked, useChatAsks } from "./chatAsks";
import { Glass, Icon } from "./chrome";
import { useChatPart } from "./inView";
import { PILL_GAP, pillsForm } from "./pillWords";
import { colors } from "./theme";
import { ThreadNamesContext } from "./threadIds";

/** The most the pills' type grows with the reader's own size of type. */
export const PILL_TYPE_MOST = 1.6;

/**
 * Above the message box while the chat has questions for the person, is paused, omp keeps a to-do list or the chat has
 * subagents, as the web app's row there on a computer (`TodoPill`, `AgentsPill`): how many questions, the pause, the tasks
 * done with the one in hand, and the agents running. A tap on the questions asks them one at a time (`QuestionRound`), one
 * on the last two opens the details on Progress or Subagents. Each pill is frosted, so it reads over the reply
 * behind it. They follow the chat themselves: each step of a running agent drew the whole message box under them (about
 * 18 ms on the owner's phone, Dec 24). `room`: the row's width, for what they say in it (`pillWords.ts`).
 */
export const ChatPills = memo(function ChatPills({
  chat,
  room,
  onAsks,
  onTodos,
  onAgents,
}: {
  chat: NativeChat;
  room: number;
  onAsks: () => void;
  onTodos: () => void;
  onAgents: () => void;
}) {
  const threads = useContext(ThreadNamesContext);
  const written = useChatPart(chat.store, ({ todos }) => todos);
  const phases = useMemo(() => namedTodos(written, threads), [written, threads]);
  const agents = useChatPart(chat.store, (snapshot) => snapshot.agents);
  const unread = useChatPart(chat.store, (snapshot) => snapshot.agentsUnread) ?? 0;
  const pausedAt = useChatPart(chat.store, (snapshot) => snapshot.pausedAt);
  const waits = useChatPart(chat.store, (snapshot) => snapshot.held.length);
  const pause = useChatPart(chat.store, (snapshot) => snapshot.usagePause);
  const asks = useQuestionsToAsk(chat);
  const { fontScale } = useWindowDimensions();
  if (asks === 0 && !holdsPills({ todos: phases, agents, pausedAt })) return null;
  const questions = answerWords(asks);
  const tasks = phases.flatMap((phase) => phase.tasks);
  const done = tasks.filter(finished).length;
  const now = currentTask(phases);
  const running = agents.filter(agentRuns).length;
  const hold = pause?.hold ?? null;
  const until = hold === null ? null : heldUntil(hold);
  const waiting = waits === 0 ? null : `· ${waits} ${waits === 1 ? "waits" : "wait"}`;
  const count = `${done}/${tasks.length}`;
  // The older ones that are not read here count as well.
  const helpers = agents.length + unread;
  const whole = agentsSaid(running, helpers);
  const few = running > 0 && running < helpers ? `${running} of ${helpers}` : String(helpers);
  const form = pillsForm(
    {
      asks: questions === null ? null : { whole: questions, count: String(asks) },
      pause:
        pausedAt === null
          ? null
          : {
              clock: until === null ? pauseClock(Date.now() - pausedAt) : `until ${until}`,
              waits: waiting,
            },
      todos: tasks.length === 0 ? null : { count, task: now?.content ?? null },
      agents: agents.length === 0 ? null : { whole, count: few },
    },
    room,
    Math.min(fontScale, PILL_TYPE_MOST),
  );
  const cut = now !== null && form.task;
  return (
    <View style={[styles.row, form.wraps && styles.wraps]}>
      {questions === null ? null : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${questions} for you`}
          accessibilityHint="Opens them one at a time"
          onPress={onAsks}
          style={({ pressed }) => pressed && styles.pressed}
        >
          <Glass style={styles.pill}>
            <Icon name="questionmark.bubble.fill" size={13} color={colors.warning} />
            <Said style={styles.asks}>{form.questions ? questions : String(asks)}</Said>
          </Glass>
        </Pressable>
      )}
      {pausedAt === null ? null : (
        <PausedPill
          chat={chat}
          pausedAt={pausedAt}
          until={until}
          waits={waits}
          reason={hold === null ? null : holdReason(pause?.percent ?? null, hold)}
          said={form.paused}
          waiting={form.waits ? waiting : null}
        />
      )}
      {tasks.length === 0 ? null : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Todos: ${done} of ${tasks.length} done${now === null ? "" : `, now: ${now.content}`}`}
          onPress={onTodos}
          style={({ pressed }) => [cut && styles.cut, pressed && styles.pressed]}
        >
          <Glass style={styles.pill}>
            <Icon name="checklist" size={13} color={colors.muted} />
            <Said style={styles.count}>{count}</Said>
            {cut ? <Said style={styles.text}>{now.content}</Said> : null}
          </Glass>
        </Pressable>
      )}
      {agents.length === 0 ? null : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={whole}
          onPress={onAgents}
          style={({ pressed }) => pressed && styles.pressed}
        >
          <Glass style={styles.pill}>
            {running > 0 ? <View style={styles.live} /> : null}
            {running > 0 && form.subagents ? null : (
              <Icon name="person.2" size={13} color={colors.muted} />
            )}
            <Said style={styles.count}>{form.subagents ? whole : few}</Said>
          </Glass>
        </Pressable>
      )}
    </View>
  );
});

/** A pill's words: on one line, whatever the reader's size of type. */
function Said({ style, children }: { style: TextStyle; children: string }) {
  return (
    <Text style={style} numberOfLines={1} maxFontSizeMultiplier={PILL_TYPE_MOST}>
      {children}
    </Text>
  );
}

/** How many questions of this chat's a tap on their pill asks. */
function useQuestionsToAsk(chat: NativeChat): number {
  // A new chat has its id once its first message went.
  const { decide, tell, do: toDo } = useAsked(useChatAsks(chat.client, () => chat.threadId));
  return decide + tell + toDo;
}

/** Whether the chat has anything for its pills to say. */
export function useHasPills(chat: NativeChat): boolean {
  const holds = useChatPart(chat.store, holdsPills);
  return useQuestionsToAsk(chat) > 0 || holds;
}

const holdsPills = ({
  todos,
  agents,
  pausedAt,
}: Pick<ChatSnapshot, "todos" | "agents" | "pausedAt">): boolean =>
  pausedAt !== null || agents.length > 0 || todos.some(({ tasks }) => tasks.length > 0);

/**
 * omp's pause, first in the row: until when, else for how long, and how many messages wait for its end. A tap says why
 * ("By a usage rule: … · resumes at 14:01"), with Resume, which the box's ▶ does at once. It was a row of its own with
 * all of that in it (the owner, 2026-12-26: too much room). `said`: the word "Paused" has room beside its sign, and
 * `waiting` is what has it of the messages.
 */
function PausedPill({
  chat,
  pausedAt,
  until,
  waits,
  reason,
  said,
  waiting,
}: {
  chat: NativeChat;
  pausedAt: number;
  until: string | null;
  waits: number;
  reason: string | null;
  said: boolean;
  waiting: string | null;
}) {
  const messages =
    waits === 0 ? null : waits === 1 ? "1 message is queued." : `${waits} messages are queued.`;
  const open = () =>
    Alert.alert(
      "Paused",
      [reason === null ? "Agents pause at their next step." : `${reason}.`, messages]
        .filter((line) => line !== null)
        .join("\n"),
      [
        {
          text: "Resume",
          onPress: () =>
            void chat
              .resume()
              .catch((failure: unknown) =>
                Alert.alert(
                  "Could not resume",
                  failure instanceof Error ? failure.message : String(failure),
                ),
              ),
        },
        { text: "Keep paused", style: "cancel" },
      ],
    );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={["Paused", until === null ? null : `until ${until}`, messages]
        .filter((part) => part !== null)
        .join(", ")}
      onPress={open}
      style={({ pressed }) => pressed && styles.pressed}
    >
      <Glass style={styles.pill}>
        <Icon name="pause.fill" size={11} color={colors.warning} />
        {said ? <Said style={styles.paused}>Paused</Said> : null}
        {until === null ? (
          <Elapsed since={pausedAt} />
        ) : (
          <Said style={styles.count}>{`until ${until}`}</Said>
        )}
        {waiting === null ? null : <Said style={styles.count}>{waiting}</Said>}
      </Glass>
    </Pressable>
  );
}

/** How long ago `since` was, counted by the second. */
function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return <Said style={styles.count}>{pauseClock(now - since)}</Said>;
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    flexShrink: 1,
    minWidth: 0,
    gap: PILL_GAP,
  },
  wraps: { flexWrap: "wrap" },
  // With a task in hand the to-do pill takes the room left, the task cut short; every other pill keeps its words.
  cut: { flexShrink: 1, minWidth: 0 },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 28,
    paddingHorizontal: 10,
    borderRadius: 14,
    overflow: "hidden",
  },
  count: { color: colors.muted, fontSize: 13, fontVariant: ["tabular-nums"] },
  paused: { color: colors.text, fontSize: 13, fontWeight: "600" },
  asks: { color: colors.text, fontSize: 13, fontWeight: "600", fontVariant: ["tabular-nums"] },
  text: { flexShrink: 1, color: colors.muted, fontSize: 13 },
  live: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.accent },
  pressed: { opacity: 0.6 },
});
