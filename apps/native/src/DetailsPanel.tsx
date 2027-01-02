/**
 * The chat's details, as the omp app's phone shows them (ⓘ): its progress (goal, omp's todo list, plan mode), its agents,
 * and the omp app's other panels after them (Workbench, Files, Ports, Browser, Agent access), in the panel that slides in
 * from the right over the chat (`RightPanel`). Its modules are switched with the tab bar at its foot (`PanelTabBar`); the
 * title names the open one, and a tap on it goes back to the one open before, for working between two. A module keeps
 * its scroll place while another is open: each one opened stays drawn, out of sight.
 */
import type { AppClient } from "@omp-app/client";
import type {
  FolderPath,
  ThreadId,
  WorkspaceRelativePath,
  WorkThreadSummary,
} from "@omp-app/contracts";
import { type KnownWord, lookUp } from "@omp-app/contracts/chat";
import type { SubagentSnapshot } from "@omp-app/contracts/chat-host";
import {
  memo,
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Pressable, type ScrollViewInstance, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { agentRuns } from "../../ui/src/agents/agentOrder";
import { agentsSaid, noAgentsSaid } from "../../ui/src/agents/agentsSaid";
import { doingNow, helperName, stateSaid } from "../../ui/src/agents/helpers";
import { useLacks } from "../../ui/src/chat/useLacks";
import { parentOf } from "../../ui/src/panels/files/names";
import { currentTask, finished, namedTodos, type TodoPhases } from "../../ui/src/todos/progress";
import { AccessTab } from "./AccessTab";
import { BrowserTab } from "./BrowserTab";
import type { NativeChat } from "./chat";
import type { OpenAsks } from "./chatAsks";
import { Icon, type IconName } from "./chrome";
import { barOrder, keepBarOrder } from "./detailsTab";
import { FilePane, FilesSplit } from "./FilePane";
import { FilesScreen } from "./FilesScreen";
import { goInFiles, useFilesPlace } from "./filesPlace";
import { GoalCard } from "./GoalCard";
import { SightContext, useChatPart } from "./inView";
import { JobsTab } from "./JobsTab";
import { KeyboardKeyPlace } from "./KeyboardKey";
import { TabsBelowContext } from "./keyboard";
import { PanelTabBar, TABS_HIGH } from "./PanelTabBar";
import { PortsTab } from "./PortsTab";
import { type DetailsTab, tabOf, tabsOf, withOrder } from "./panelTabs";
import { QuestionsTab } from "./QuestionsTab";
import { PanelScroll } from "./sideSwipeScroll";
import { Sight } from "./sight";
import { colors } from "./theme";
import { ThreadNamesContext } from "./threadIds";
import { useToTop } from "./toTop";
import { UsageTab } from "./UsageTab";
import { WorkbenchScreen } from "./WorkbenchScreen";

export const DetailsPanel = memo(function DetailsPanel({
  client,
  chat,
  threadId,
  folder,
  tab: asked,
  onTab,
  onClose,
  onOpenThread,
  onAsks,
  onOpenFile,
  onOpenWide = null,
  onOpenChat,
  onOpenHelper,
}: {
  client: AppClient;
  chat: NativeChat;
  /** The chat's id: a new one gets it while the details are open. */
  threadId: ThreadId | null;
  /** The chat's folder: the Files tab's. */
  folder: FolderPath | null;
  tab: DetailsTab;
  onTab: (tab: DetailsTab) => void;
  onClose: () => void;
  /** A Workbench thread, opened over the chat. */
  onOpenThread: (thread: WorkThreadSummary) => void;
  /** To the chat's questions, from the top of its Workbench. */
  onAsks: OpenAsks;
  onOpenFile: (folder: FolderPath, path: WorkspaceRelativePath) => void;
  /** In a wide window a file opens under its folder's list, and this puts it over the whole window; null elsewhere. */
  onOpenWide?: ((folder: FolderPath, path: WorkspaceRelativePath) => void) | null;
  /** Another chat (one an agent-access command ran from). */
  onOpenChat: (threadId: ThreadId) => void;
  /** One of the chat's subagents, on a screen of its own. */
  onOpenHelper: (id: string) => void;
}) {
  const insets = useSafeAreaInsets();
  const atTop = useToTop();
  const { dir, open } = useFilesPlace(folder);
  const agents = useChatPart(chat.store, ({ agents }) => agents);
  const unread = useChatPart(chat.store, ({ agentsUnread }) => agentsUnread);
  const known = useChatPart(chat.store, ({ agentsKnown }) => agentsKnown);
  const [order, setOrder] = useState(barOrder);
  // The modules this chat has: another program's may lack some. One asked for that it lacks opens as its first.
  const tabs = tabsOf(order, useLacks(chat));
  const tab = tabs.includes(asked) ? asked : (tabs[0] ?? asked);
  // The chat reads its newest ones as it opens; their list is of all.
  useEffect(() => {
    if (tab === "agents" && unread !== null) chat.readAllAgents();
  }, [tab, unread, chat]);
  // The module open before this one: the title goes back to it. And every module opened, kept drawn.
  const [previous, setPrevious] = useState<DetailsTab | null>(null);
  const [visited, setVisited] = useState<ReadonlySet<DetailsTab>>(() => new Set([tab]));
  const shown = useRef(tab);
  useEffect(() => {
    if (shown.current === tab) return;
    setPrevious(shown.current);
    shown.current = tab;
    setVisited((before) => (before.has(tab) ? before : new Set([...before, tab])));
  }, [tab]);
  const panelSight = useContext(SightContext);
  /** Each module's own: out of sight while another one is open, as nothing it follows is then drawn for it. */
  const sights = useRef(new Map<DetailsTab, Sight>()).current;
  const sightOf = (id: DetailsTab): Sight => {
    const made = sights.get(id) ?? new Sight(panelSight);
    sights.set(id, made);
    return made;
  };
  useLayoutEffect(() => {
    for (const [id, sight] of sights) sight.hide("another module", id !== tab);
  }, [tab, sights]);
  /** Each module as it was drawn last. */
  const drawn = useRef(new Map<DetailsTab, ReactNode>()).current;
  // The scrolling body of each module that has one, to take it to its top when its tab is tapped again.
  const bodies = useRef(new Map<DetailsTab, ScrollViewInstance | null>()).current;
  const body = (id: DetailsTab, content: ReactNode): ReactNode => (
    <PanelScroll
      automaticallyAdjustsScrollIndicatorInsets={false}
      scrollsToTop={atTop}
      ref={(view) => {
        bodies.set(id, view);
      }}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      automaticallyAdjustKeyboardInsets
      contentContainerStyle={styles.body}
    >
      {content}
    </PanelScroll>
  );
  const module = (id: DetailsTab): ReactNode => {
    switch (id) {
      case "agents":
        return body(
          id,
          <Subagents
            agents={agents}
            unread={unread ?? 0}
            known={threadId === null || known}
            onOpen={onOpenHelper}
          />,
        );
      case "workbench":
        return threadId === null ? (
          <Text style={[styles.empty, styles.pad]}>
            This chat's Workbench is available after its first reply.
          </Text>
        ) : (
          <WorkbenchScreen
            client={client}
            chatId={threadId}
            onOpen={onOpenThread}
            onAsks={onAsks}
          />
        );
      case "files":
        return folder === null ? (
          <Text style={[styles.empty, styles.pad]}>This chat has no folder.</Text>
        ) : (
          <FilesSplit
            list={
              <>
                {dir === "" ? null : (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Parent folder"
                    onPress={() => goInFiles(folder, { dir: parentOf(dir) })}
                    style={({ pressed }) => [styles.up, pressed && styles.pressed]}
                  >
                    <Icon name="chevron.left" size={13} color={colors.accent} />
                    <Text style={styles.upText} numberOfLines={1}>
                      {dir}
                    </Text>
                  </Pressable>
                )}
                <FilesScreen
                  key={dir}
                  client={client}
                  folder={folder}
                  dir={dir}
                  opened={onOpenWide === null ? null : open}
                  onOpenFile={(path) => {
                    if (onOpenWide === null) onOpenFile(folder, path);
                    else goInFiles(folder, { open: path });
                  }}
                  onOpenDir={(next) => goInFiles(folder, { dir: next })}
                />
              </>
            }
            file={
              onOpenWide === null || open === null ? null : (
                <FilePane
                  key={open}
                  client={client}
                  folder={folder}
                  path={open}
                  onOpenFile={onOpenFile}
                  onWide={() => {
                    goInFiles(folder, { open: null });
                    onOpenWide(folder, open);
                  }}
                  onClose={() => goInFiles(folder, { open: null })}
                />
              )
            }
          />
        );
      case "browser":
        return <BrowserTab client={client} />;
      case "progress":
        return body(id, <Progress chat={chat} />);
      case "jobs":
        return body(id, <JobsTab chat={chat} onAgent={onOpenHelper} />);
      case "questions":
        return body(id, <QuestionsTab chat={chat} />);
      case "usage":
        return body(id, <UsageTab chat={chat} />);
      case "ports":
        return body(
          id,
          <View style={[styles.pad, styles.padTop]}>
            <PortsTab client={client} />
          </View>,
        );
      case "access":
        return body(
          id,
          <View style={[styles.pad, styles.padTop]}>
            <AccessTab client={client} onOpenChat={onOpenChat} />
          </View>,
        );
    }
  };
  return (
    <View style={[styles.panel, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <View style={styles.head}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            previous === null
              ? tabOf(tab).title
              : `${tabOf(tab).title}, back to ${tabOf(previous).title}`
          }
          disabled={previous === null}
          onPress={() => previous !== null && onTab(previous)}
          hitSlop={8}
          style={({ pressed }) => [styles.titleButton, pressed && styles.pressed]}
        >
          <Text style={styles.title}>{tabOf(tab).title}</Text>
          {previous === null ? null : (
            <View style={styles.back}>
              <Icon name="arrow.uturn.backward" size={11} color={colors.muted} />
              <Text style={styles.backText} numberOfLines={1}>
                {tabOf(previous).title}
              </Text>
            </View>
          )}
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close the details"
          onPress={onClose}
          hitSlop={12}
          style={({ pressed }) => [styles.close, pressed && styles.pressed]}
        >
          <Icon name="xmark" size={16} color={colors.muted} />
        </Pressable>
      </View>
      <View style={styles.fill}>
        <TabsBelowContext.Provider value={TABS_HIGH}>
          {[...visited].map((id) => {
            // One not shown stays as it was, and hears nothing of the reply until it is shown again.
            if (id === tab || !drawn.has(id)) drawn.set(id, module(id));
            return (
              <View key={id} style={id === tab ? styles.fill : styles.hidden}>
                <SightContext.Provider value={sightOf(id)}>
                  <KeyboardKeyPlace inner>{drawn.get(id)}</KeyboardKeyPlace>
                </SightContext.Provider>
              </View>
            );
          })}
        </TabsBelowContext.Provider>
      </View>
      <PanelTabBar
        order={tabs}
        current={tab}
        onPick={onTab}
        onAgain={() => bodies.get(tab)?.scrollTo({ y: 0, animated: true })}
        onReorder={(moved) => {
          const next = withOrder(order, moved);
          setOrder(next);
          keepBarOrder(next);
        }}
      />
    </View>
  );
});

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
  abandoned: { icon: "minus.circle", color: colors.muted, said: "Canceled" },
};

function Progress({ chat }: { chat: NativeChat }) {
  const threads = useContext(ThreadNamesContext);
  const written = useChatPart(chat.store, ({ todos }) => todos);
  const phases = useMemo(() => namedTodos(written, threads), [written, threads]);
  const plan = useChatPart(chat.store, ({ planMode }) => planMode);
  const tasks = phases.flatMap((phase) => phase.tasks);
  const done = tasks.filter(finished).length;
  const now = currentTask(phases);
  const lacks = useLacks(chat);
  return (
    <>
      {lacks.has("goal") ? null : (
        <Section title="Goal">
          <GoalCard chat={chat} />
        </Section>
      )}
      <Section
        title="Todos"
        {...(tasks.length > 0 ? { aside: `${done}/${tasks.length} done` } : {})}
      >
        {tasks.length === 0 ? (
          <Text style={styles.muted}>The agent has no to-do list in this chat.</Text>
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
                ? "On. The agent plans and changes nothing until you approve."
                : "Off. The agent works on the chat directly."}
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

/** The colour of each state's dot. */
const DOT: Record<KnownWord<SubagentSnapshot["status"]>, string> = {
  pending: colors.accent,
  running: colors.accent,
  completed: "#6fbf73",
  failed: colors.danger,
  aborted: colors.warning,
};

function Subagents({
  agents,
  unread,
  known,
  onOpen,
}: {
  agents: readonly SubagentSnapshot[];
  /** How many more the chat has, still to be read. */
  unread: number;
  /** With no `agents`, it has none, and they are not only still to be read. */
  known: boolean;
  onOpen: (agentId: string) => void;
}) {
  if (agents.length === 0)
    return (
      <Section title="Subagents">
        <Text style={styles.muted}>{noAgentsSaid(known)}</Text>
      </Section>
    );
  return (
    <Section
      title="Subagents"
      aside={agentsSaid(agents.filter(agentRuns).length, agents.length + unread)}
    >
      {agents.map((agent) => {
        const said = stateSaid(agent);
        const now = agentRuns(agent) ? doingNow(agent) : undefined;
        const name = helperName(agent.id, agents);
        return (
          <Pressable
            key={agent.id}
            accessibilityRole="button"
            onPress={() => onOpen(agent.id)}
            style={({ pressed }) => [styles.agent, pressed && styles.pressed]}
            accessibilityLabel={`${name}: ${agent.agent}, ${said}${now === undefined ? "" : `, ${now}`}`}
          >
            <View style={styles.row}>
              <View
                style={[styles.dot, { backgroundColor: lookUp(DOT, agent.status, colors.muted) }]}
              />
              <Text style={[styles.text, styles.grow]} numberOfLines={1}>
                {name}
              </Text>
            </View>
            <Text style={styles.agentLine} numberOfLines={1}>
              {agent.agent} · {said}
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
  // A slim head, the tab's room below it (2026-12-04: a 44-pt row with paddings left a band of empty space over each
  // tab); the title and × keep their touch room through `hitSlop`.
  head: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingTop: 4,
  },
  title: { color: colors.text, fontSize: 17, fontWeight: "600" },
  titleButton: { flexDirection: "row", alignItems: "baseline", gap: 10, flexShrink: 1 },
  back: { flexDirection: "row", alignItems: "center", gap: 4, flexShrink: 1 },
  backText: { color: colors.muted, fontSize: 13 },
  close: { width: 44, height: 32, alignItems: "center", justifyContent: "center" },
  hidden: { display: "none" },
  body: { paddingBottom: 40 },
  fill: { flex: 1 },
  pad: { paddingHorizontal: 16 },
  padTop: { paddingTop: 12 },
  empty: { color: colors.muted, fontSize: 14, lineHeight: 20, paddingTop: 14 },
  up: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 16,
    minHeight: 36,
  },
  upText: { flex: 1, color: colors.accent, fontSize: 14 },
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
