/**
 * The chat's details, as the omp app's phone shows them (ⓘ): its progress (goal, omp's todo list, plan mode), its agents,
 * and the panels after them, on tabs, in the panel that slides in from the right over the chat (`RightPanel`).
 */
import type { SubagentSnapshot } from "@omp-app/contracts/chat-host";
import { type ReactNode, useState, useSyncExternalStore } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { agentsSaid } from "../../ui/src/agents/agentsSaid";
import { currentTask, finished, type TodoPhases } from "../../ui/src/todos/progress";
import { AgentView, agentName, isRunning } from "./AgentView";
import type { NativeChat } from "./chat";
import { Icon, type IconName } from "./chrome";
import { GoalCard } from "./GoalCard";
import { JobsTab } from "./JobsTab";
import { QuestionsTab } from "./QuestionsTab";
import { colors } from "./theme";
import { UsageTab } from "./UsageTab";

export type DetailsTab = "usage" | "agents" | "progress" | "jobs" | "questions";

/** In the omp app's order. */
const TABS: readonly { readonly id: DetailsTab; readonly title: string }[] = [
  { id: "usage", title: "Usage" },
  { id: "agents", title: "Agents" },
  { id: "progress", title: "Progress" },
  { id: "jobs", title: "Jobs" },
  { id: "questions", title: "Questions" },
];

export function DetailsPanel({
  chat,
  tab,
  onTab,
  onClose,
}: {
  chat: NativeChat;
  tab: DetailsTab;
  onTab: (tab: DetailsTab) => void;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  // The agent the Agents tab shows in full (its Agent Hub view), by id; null for the list.
  const [agentId, setAgentId] = useState<string | null>(null);
  const agents = useSyncExternalStore(chat.store.subscribe, () => chat.store.getSnapshot().agents);
  const agent = tab === "agents" ? agents.find((each) => each.id === agentId) : undefined;
  return (
    <View style={[styles.panel, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <View style={styles.head}>
        <Text style={styles.title}>Details</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close the details"
          onPress={onClose}
          hitSlop={10}
          style={({ pressed }) => pressed && styles.pressed}
        >
          <Icon name="xmark" size={16} color={colors.muted} />
        </Pressable>
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        // Its own height only: in the right panel's column a horizontal list otherwise grows to fill it, and its tabs
        // stretched into tall blocks.
        style={styles.tabBar}
        contentContainerStyle={styles.tabs}
        accessibilityRole="tablist"
      >
        {TABS.map((item) => (
          <Pressable
            key={item.id}
            accessibilityRole="tab"
            accessibilityState={{ selected: item.id === tab }}
            onPress={() => onTab(item.id)}
            style={[styles.tab, item.id === tab && styles.tabOn]}
          >
            <Text style={[styles.tabText, item.id === tab && styles.tabTextOn]}>{item.title}</Text>
          </Pressable>
        ))}
      </ScrollView>
      {agent !== undefined ? (
        <AgentView chat={chat} agent={agent} onBack={() => setAgentId(null)} />
      ) : (
        <ScrollView contentContainerStyle={styles.body}>
          {tab === "progress" ? (
            <Progress chat={chat} />
          ) : tab === "agents" ? (
            <Agents agents={agents} onOpen={setAgentId} />
          ) : tab === "jobs" ? (
            <JobsTab
              chat={chat}
              onAgent={(id) => {
                setAgentId(id);
                onTab("agents");
              }}
            />
          ) : tab === "questions" ? (
            <QuestionsTab chat={chat} />
          ) : tab === "usage" ? (
            <UsageTab chat={chat} />
          ) : null}
        </ScrollView>
      )}
    </View>
  );
}

function Section({
  title,
  aside,
  children,
}: {
  title: string;
  aside?: string;
  children: ReactNode;
}) {
  return (
    <View style={styles.section}>
      <View style={styles.sectionHead}>
        <Text style={styles.sectionTitle}>{title}</Text>
        {aside === undefined ? null : <Text style={styles.aside}>{aside}</Text>}
      </View>
      {children}
    </View>
  );
}

/** omp's todo statuses: their icon and colour, and whether the text is struck through. */
const TODO: Record<
  TodoPhases[number]["tasks"][number]["status"],
  { icon: IconName; color: string; said: string }
> = {
  in_progress: { icon: "circle.dotted.circle", color: colors.accent, said: "Now" },
  pending: { icon: "circle", color: colors.muted, said: "To do" },
  completed: { icon: "checkmark.circle.fill", color: colors.muted, said: "Done" },
  abandoned: { icon: "minus.circle", color: colors.muted, said: "Dropped" },
};

function Progress({ chat }: { chat: NativeChat }) {
  const snapshot = useSyncExternalStore(chat.store.subscribe, chat.store.getSnapshot);
  const phases = snapshot.todos;
  const tasks = phases.flatMap((phase) => phase.tasks);
  const done = tasks.filter(finished).length;
  const now = currentTask(phases);
  const plan = snapshot.planMode;
  return (
    <>
      <Section title="Goal">
        <GoalCard chat={chat} />
      </Section>
      <Section
        title="Todos"
        {...(tasks.length > 0 ? { aside: `${done}/${tasks.length} done` } : {})}
      >
        {tasks.length === 0 ? (
          <Text style={styles.muted}>omp keeps no todo list in this chat.</Text>
        ) : (
          <>
            {now === null ? null : (
              <Text style={styles.body2}>
                Now: <Text style={styles.text}>{now.content}</Text>
              </Text>
            )}
            {phases.map((phase, at) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: omp's phases keep their order
              <View key={at} style={styles.phase}>
                {phase.name === "" ? null : <Text style={styles.phaseName}>{phase.name}</Text>}
                {phase.tasks.map((task, index) => {
                  const status = TODO[task.status];
                  return (
                    <View
                      // biome-ignore lint/suspicious/noArrayIndexKey: omp's tasks keep their order
                      key={index}
                      style={styles.task}
                      accessibilityLabel={`${status.said}: ${task.content}`}
                    >
                      <Icon name={status.icon} size={15} color={status.color} />
                      <Text style={[styles.taskText, finished(task) && styles.struck]}>
                        {task.content}
                      </Text>
                    </View>
                  );
                })}
              </View>
            ))}
          </>
        )}
      </Section>
      {plan?.available === true ? (
        <Section title="Plan mode">
          <View style={styles.row}>
            <Text style={[styles.body2, styles.grow]}>
              {plan.enabled
                ? "On: omp plans and changes nothing until you approve."
                : "Off: omp works on the chat directly."}
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => void chat.setPlanMode(!plan.enabled).catch(() => undefined)}
              style={({ pressed }) => [styles.button, pressed && styles.pressed]}
            >
              <Text style={styles.buttonText}>{plan.enabled ? "Turn off" : "Turn on"}</Text>
            </Pressable>
          </View>
        </Section>
      ) : null}
    </>
  );
}

/** Each of omp's subagent states: the word the Agent Hub shows, and the colour of its dot. */
const AGENT: Record<SubagentSnapshot["status"], { said: string; dot: string }> = {
  pending: { said: "pending", dot: colors.accent },
  running: { said: "running", dot: colors.accent },
  completed: { said: "completed", dot: "#6fbf73" },
  failed: { said: "failed", dot: colors.danger },
  aborted: { said: "aborted", dot: colors.warning },
};

function Agents({
  agents,
  onOpen,
}: {
  agents: readonly SubagentSnapshot[];
  onOpen: (agentId: string) => void;
}) {
  if (agents.length === 0)
    return (
      <Section title="Agents">
        <Text style={styles.muted}>
          No subagents in this chat yet. omp starts them with its task tool.
        </Text>
      </Section>
    );
  return (
    <Section title="Agents" aside={agentsSaid(agents.filter(isRunning).length, agents.length)}>
      {agents.map((agent) => {
        const status = AGENT[agent.status];
        // What it does now, as omp reports it: its current tool's intent, else its last intent.
        const now = isRunning(agent)
          ? (agent.progress?.currentToolIntent ?? agent.progress?.lastIntent)
          : undefined;
        const name = agentName(agent);
        return (
          <Pressable
            key={agent.id}
            accessibilityRole="button"
            onPress={() => onOpen(agent.id)}
            style={({ pressed }) => [styles.agent, pressed && styles.pressed]}
            accessibilityLabel={`${name}: ${agent.agent}, ${status.said}${now === undefined ? "" : `, ${now}`}`}
          >
            <View style={styles.row}>
              <View style={[styles.dot, { backgroundColor: status.dot }]} />
              <Text style={[styles.text, styles.grow]} numberOfLines={1}>
                {name}
              </Text>
            </View>
            <Text style={styles.agentLine} numberOfLines={1}>
              {agent.agent} · {status.said}
              {now === undefined ? "" : ` · ${now}`}
            </Text>
          </Pressable>
        );
      })}
    </Section>
  );
}

const styles = StyleSheet.create({
  panel: { flex: 1 },
  head: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 8,
  },
  title: { color: colors.text, fontSize: 17, fontWeight: "600" },
  tabBar: { flexGrow: 0, flexShrink: 0 },
  tabs: { gap: 6, paddingHorizontal: 12, paddingBottom: 8, alignItems: "center" },
  tab: { minHeight: 36, justifyContent: "center", paddingHorizontal: 14, borderRadius: 18 },
  tabOn: { backgroundColor: colors.surface },
  tabText: { color: colors.muted, fontSize: 15 },
  tabTextOn: { color: colors.text, fontWeight: "600" },
  body: { paddingBottom: 40 },
  section: {
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  sectionHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  sectionTitle: { color: colors.text, fontSize: 15, fontWeight: "600" },
  aside: { color: colors.muted, fontSize: 13, fontVariant: ["tabular-nums"] },
  muted: { color: colors.muted, fontSize: 14 },
  body2: { color: colors.muted, fontSize: 14 },
  text: { color: colors.text, fontSize: 15 },
  phase: { gap: 6 },
  phaseName: { color: colors.muted, fontSize: 13, fontWeight: "600" },
  task: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
  taskText: { flex: 1, color: colors.text, fontSize: 15 },
  struck: { color: colors.muted, textDecorationLine: "line-through" },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  grow: { flex: 1 },
  button: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: colors.surface,
  },
  pressed: { opacity: 0.7 },
  buttonText: { color: colors.text, fontSize: 14, fontWeight: "500" },
  agent: { gap: 2, paddingVertical: 4 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  agentLine: { color: colors.muted, fontSize: 13, paddingLeft: 15 },
});
