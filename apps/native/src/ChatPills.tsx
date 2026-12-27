import { useEffect, useState } from "react";
import { Alert, Pressable, StyleSheet, Text, View } from "react-native";
import { agentRuns } from "../../ui/src/agents/agentOrder";
import { agentsSaid } from "../../ui/src/agents/agentsSaid";
import { pauseClock } from "../../ui/src/chat/pauseClock";
import type { ChatSnapshot } from "../../ui/src/chat/store";
import { heldUntil, holdReason } from "../../ui/src/chat/usagePause";
import { currentTask, finished } from "../../ui/src/todos/progress";
import type { NativeChat } from "./chat";
import { Glass, Icon } from "./chrome";
import { useChatPart } from "./inView";
import { colors } from "./theme";

/**
 * Above the message box while the chat is paused, omp keeps a to-do list or the chat has subagents, as the web app's row
 * there on a computer (`TodoPill`, `AgentsPill`): the pause, the tasks done with the one in hand, and the agents running.
 * A tap on the last two opens the details on Progress or Subagents. Each pill is frosted, so it reads over the reply
 * behind it. They follow the chat themselves: each step of a running agent drew the whole message box under them (about
 * 18 ms on the owner's phone, Dec 24).
 */
export function ChatPills({
  chat,
  onTodos,
  onAgents,
}: {
  chat: NativeChat;
  onTodos: () => void;
  onAgents: () => void;
}) {
  const phases = useChatPart(chat.store, ({ todos }) => todos);
  const agents = useChatPart(chat.store, (snapshot) => snapshot.agents);
  const unread = useChatPart(chat.store, (snapshot) => snapshot.agentsUnread) ?? 0;
  const pausedAt = useChatPart(chat.store, (snapshot) => snapshot.pausedAt);
  if (!hasPills({ todos: phases, agents, pausedAt })) return null;
  const tasks = phases.flatMap((phase) => phase.tasks);
  const done = tasks.filter(finished).length;
  const now = currentTask(phases);
  const running = agents.filter(agentRuns).length;
  return (
    <View style={styles.row}>
      {pausedAt === null ? null : <PausedPill chat={chat} pausedAt={pausedAt} />}
      {tasks.length === 0 ? null : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Todos: ${done} of ${tasks.length} done${now === null ? "" : `, now: ${now.content}`}`}
          onPress={onTodos}
          style={({ pressed }) => [styles.grow, pressed && styles.pressed]}
        >
          <Glass style={styles.pill}>
            <Icon name="checklist" size={13} color={colors.muted} />
            <Text style={styles.count}>
              {done}/{tasks.length}
            </Text>
            {now === null ? null : (
              <Text style={styles.text} numberOfLines={1}>
                {now.content}
              </Text>
            )}
          </Glass>
        </Pressable>
      )}
      {agents.length === 0 ? null : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={agentsSaid(running, agents.length + unread)}
          onPress={onAgents}
          style={({ pressed }) => pressed && styles.pressed}
        >
          <Glass style={styles.pill}>
            {running > 0 ? (
              <View style={styles.live} />
            ) : (
              <Icon name="person.2" size={13} color={colors.muted} />
            )}
            <Text style={styles.text} numberOfLines={1}>
              {agentsSaid(running, agents.length + unread)}
            </Text>
          </Glass>
        </Pressable>
      )}
    </View>
  );
}

/** Whether the chat has anything for its pills to say. */
export const hasPills = ({
  todos,
  agents,
  pausedAt,
}: Pick<ChatSnapshot, "todos" | "agents" | "pausedAt">): boolean =>
  pausedAt !== null || agents.length > 0 || todos.some(({ tasks }) => tasks.length > 0);

/**
 * omp's pause, first in the row: until when, else for how long, and how many messages wait for its end. A tap says why
 * ("By a usage rule: … · resumes at 14:01"), with Resume, which the box's ▶ does at once. It was a row of its own with
 * all of that in it (the owner, 2026-12-26: too much room).
 */
function PausedPill({ chat, pausedAt }: { chat: NativeChat; pausedAt: number }) {
  const waits = useChatPart(chat.store, (snapshot) => snapshot.held.length);
  const pause = useChatPart(chat.store, (snapshot) => snapshot.usagePause);
  const hold = pause?.hold ?? null;
  const until = hold === null ? null : heldUntil(hold);
  const waiting = waits === 0 ? null : waits === 1 ? "1 message waits." : `${waits} messages wait.`;
  const open = () =>
    Alert.alert(
      "Paused",
      [
        hold === null
          ? "Every agent holds at its next step."
          : `${holdReason(pause?.percent ?? null, hold)}.`,
        waiting,
      ]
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
                  "Not resumed",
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
      accessibilityLabel={["Paused", until === null ? null : `until ${until}`, waiting]
        .filter((part) => part !== null)
        .join(", ")}
      onPress={open}
      style={({ pressed }) => pressed && styles.pressed}
    >
      <Glass style={styles.pill}>
        <Icon name="pause.fill" size={11} color={colors.warning} />
        <Text style={styles.paused} numberOfLines={1}>
          Paused
        </Text>
        {until === null ? (
          <Elapsed since={pausedAt} />
        ) : (
          <Text style={styles.count}>until {until}</Text>
        )}
        {waits === 0 ? null : (
          <Text style={styles.count}>
            · {waits} {waits === 1 ? "waits" : "wait"}
          </Text>
        )}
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
  return <Text style={styles.count}>{pauseClock(now - since)}</Text>;
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    flexShrink: 1,
    minWidth: 0,
    gap: 6,
    paddingHorizontal: 8,
    paddingBottom: 6,
  },
  // The to-do pill takes the room left, its task cut short; the agents pill keeps its words.
  grow: { flexShrink: 1, minWidth: 0 },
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
  text: { flexShrink: 1, color: colors.muted, fontSize: 13 },
  live: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.accent },
  pressed: { opacity: 0.6 },
});
