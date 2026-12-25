import { Pressable, StyleSheet, Text, View } from "react-native";
import { agentRuns } from "../../ui/src/agents/agentOrder";
import { agentsSaid } from "../../ui/src/agents/agentsSaid";
import { currentTask, finished } from "../../ui/src/todos/progress";
import type { NativeChat } from "./chat";
import { Glass, Icon } from "./chrome";
import { useChatPart } from "./inView";
import { colors } from "./theme";

/**
 * Above the message box while omp keeps a to-do list or the chat has subagents, as the web app's row there on a computer
 * (`TodoPill`, `AgentsPill`): the tasks done with the one in hand, and the agents running. A tap opens the details on
 * Progress or Agents. Each pill is frosted, so it reads over the reply behind it. They follow the chat themselves: each
 * step of a running agent drew the whole message box under them (about 18 ms on the owner's phone, Dec 24).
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
  const tasks = phases.flatMap((phase) => phase.tasks);
  if (tasks.length === 0 && agents.length === 0) return null;
  const done = tasks.filter(finished).length;
  const now = currentTask(phases);
  const running = agents.filter(agentRuns).length;
  return (
    <View style={styles.row}>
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
          accessibilityLabel={`Agents: ${agentsSaid(running, agents.length)}`}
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
              {agentsSaid(running, agents.length)}
            </Text>
          </Glass>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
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
  text: { flexShrink: 1, color: colors.muted, fontSize: 13 },
  live: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.accent },
  pressed: { opacity: 0.6 },
});
