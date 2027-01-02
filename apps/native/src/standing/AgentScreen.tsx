/**
 * An agent's page, pushed over the chats as the dashboard is: whether something may wake it, its jobs, what wakes it, what
 * it does, the notes its jobs leave each other, and what it may use. Each part changes where it stands, at the press. The
 * box that gives it a job stands at the foot, where the app's boxes are: its panels open in the keyboard's place, and it
 * is in reach however far the page is scrolled.
 */
import type { AppClient } from "@omp-app/client";
import type {
  Agent,
  AgentId,
  AgentJob,
  AgentNote,
  FolderPath,
  WorkspaceRelativePath,
  WorkThreadImageUpload,
} from "@omp-app/contracts";
import { memo, type ReactNode, useRef } from "react";
import { Alert, ScrollView, type ScrollViewInstance, StyleSheet, Text, View } from "react-native";
import Animated from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLate } from "../../../ui/src/late";
import { useDrawn } from "../../../ui/src/perf/drawn";
import { agentFolder, useAgentPage } from "../../../ui/src/standing/useAgents";
import { jobOf, rowLine } from "../../../ui/src/standing/words";
import { fmtCost } from "../../../ui/src/vendor/collab-web/lib/format";
import { AppSwitch } from "../AppSwitch";
import { callId } from "../callId";
import { Heading, kit } from "../dashboard/kit";
import { useMinutes } from "../inView";
import { useKeyboardRoom } from "../keyboard";
import { useLatest } from "../latest";
import { LinkPlace } from "../links";
import { sayFailure } from "../panelReads";
import { ThreadBox } from "../ThreadBox";
import { colors } from "../theme";
import { useToTop } from "../toTop";
import { Brief, TitleMenu } from "./AboutIt";
import { Jobs } from "./Jobs";
import { LimitsPart, MayUsePart } from "./MayUse";
import { Notes } from "./Notes";
import { useSaid } from "./useSaid";
import { WakesPart } from "./Wakes";

export function AgentScreen({
  client,
  id,
  onOpenThread,
  onOpenFile,
  onGone,
}: {
  client: AppClient;
  id: AgentId;
  /** A job's thread; `folder`: where its file links start. */
  onOpenThread: (
    thread: { readonly id: NonNullable<AgentJob["thread"]>; readonly title: string },
    folder: FolderPath | null,
  ) => void;
  onOpenFile: (folder: FolderPath, path: WorkspaceRelativePath) => void;
  /** It was deleted here: the page goes, from the press on. */
  onGone: () => void;
}) {
  const { page, problem, gone, change, give, onItsWay, stopJob, stopping, remove } = useAgentPage(
    client,
    id,
  );
  useDrawn("agent page");
  const room = useKeyboardRoom(useSafeAreaInsets().bottom, 0);
  const atTop = useToTop();
  const folder = agentFolder(id);
  const list = useRef<ScrollViewInstance>(null);
  const openJob = useLatest(({ thread, title }: Pick<AgentJob, "thread" | "title">) => {
    if (thread !== null) onOpenThread({ id: thread, title }, folder);
  });
  const openNote = useLatest((note: AgentNote) =>
    openJob({ thread: note.thread, title: jobOf(note, page?.jobs ?? [])?.title ?? "" }),
  );
  const setOn = useLatest((on: boolean) => change("on", (agent) => ({ ...agent, on })));
  const setWakes = useLatest(
    (on: string, how: (wakes: Agent["wakes"]) => Agent["wakes"]): Promise<void> =>
      change(on, (agent) => ({ ...agent, wakes: how(agent.wakes) })),
  );
  const send = useLatest(async (text: string, images: WorkThreadImageUpload[]) => {
    // It stands first among the jobs from the press on: that is where the eye goes.
    list.current?.scrollTo({ y: 0 });
    await give(callId(), text, images);
    return undefined;
  });
  if (page === null || gone)
    return (
      <Nothing words={gone ? "This agent is no longer available." : problem} reading={!gone} />
    );
  const { agent } = page;
  return (
    <LinkPlace client={client} folder={folder} onOpenFile={onOpenFile}>
      <Animated.View style={[styles.screen, room.screenStyle]}>
        <ScrollView
          ref={list}
          automaticallyAdjustsScrollIndicatorInsets={false}
          scrollsToTop={atTop}
          style={styles.scroll}
          contentContainerStyle={styles.parts}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          // A job that begins or ends above what is being read leaves it where it is.
          maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
        >
          <Head
            about={agent.about}
            on={agent.on}
            jobs={page.jobs}
            next={page.next}
            onSwitch={setOn}
          />
          <Part title="Jobs">
            <Jobs
              jobs={page.jobs}
              onItsWay={onItsWay}
              stopping={stopping}
              onOpen={openJob}
              onStop={stopJob}
            />
          </Part>
          <Part title="Triggers" hint="Each trigger starts a separate job.">
            <WakesPart
              agent={id}
              wakes={agent.wakes}
              problems={page.problems}
              onChange={setWakes}
            />
          </Part>
          <Part title="Instructions" hint="Every job starts with this.">
            <Brief id={id} text={agent.brief} onChange={change} />
          </Part>
          <Part
            title="Notes"
            hint="Notes that the agent's jobs leave for later jobs, up to one page."
          >
            <Notes notes={page.notes} jobs={page.jobs} onOpen={openNote} />
          </Part>
          <Part
            title="Permissions"
            hint="The agent has its own folder. It cannot use anything else on the computer unless you allow it here."
          >
            <MayUsePart
              client={client}
              name={agent.name}
              can={agent.can}
              sends={agent.sends === true}
              open={page.open}
              onChange={change}
            />
          </Part>
          <Part title="Limits" hint={`Last seven days: ${fmtCost(page.week)}`}>
            <LimitsPart
              client={client}
              model={agent.model}
              jobsADay={agent.jobsADay}
              dollarsAWeek={agent.dollarsAWeek}
              onChange={change}
            />
          </Part>
        </ScrollView>
        <TitleMenu
          name={agent.name}
          about={agent.about}
          onChange={change}
          onDelete={() => {
            onGone();
            remove().catch((failure: unknown) =>
              Alert.alert(`Could not delete ${agent.name}`, sayFailure(failure)),
            );
          }}
        />
        <ThreadBox
          client={client}
          box="agent"
          title={agent.name}
          label={`Assign a job to ${agent.name}`}
          placeholder="Assign a job…"
          sendLabel="Assign job"
          kept={`new:agent:${id}`}
          sent={null}
          localFolder={undefined}
          to={null}
          onSend={send}
          testID="agent-job"
        />
      </Animated.View>
    </LinkPlace>
  );
}

/** In place of the page: it is gone, could not be read, or is on its way. */
function Nothing({ words, reading }: { words: string | null; reading: boolean }) {
  const late = useLate();
  return (
    <View style={styles.nothing}>
      <Text style={[kit.muted, styles.centered]}>
        {words ?? (reading && late ? "Loading the agent…" : "")}
      </Text>
    </View>
  );
}

/** What it is for and what it does now, and whether anything wakes it. */
const Head = memo(function Head({
  about,
  on,
  jobs,
  next,
  onSwitch,
}: {
  about: string;
  on: boolean;
  onSwitch: (on: boolean) => Promise<void>;
} & Pick<Parameters<typeof rowLine>[0], "jobs" | "next">) {
  const now = useMinutes() * 60_000;
  const [problem, act] = useSaid();
  return (
    <View style={styles.part}>
      <View style={styles.head}>
        <View style={styles.words}>
          {about === "" ? null : <Text style={kit.text}>{about}</Text>}
          <Text
            style={[kit.muted, jobs.some(({ state }) => state === "asks") && styles.warning]}
            numberOfLines={2}
          >
            {rowLine({ on, jobs, next }, now)}
          </Text>
        </View>
        <Text style={kit.muted}>{on ? "On" : "Off"}</Text>
        <AppSwitch
          accessibilityLabel="Allow triggers"
          value={on}
          onValueChange={(to) => act(onSwitch(to))}
        />
      </View>
      {problem === null ? null : <Text style={kit.problem}>{problem}</Text>}
    </View>
  );
});

/** One part of the page under its name; `hint` says in a line what it is. */
function Part({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <View style={styles.part}>
      <View>
        <Heading>{title}</Heading>
        {hint === undefined ? null : <Text style={styles.hint}>{hint}</Text>}
      </View>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  scroll: { flex: 1 },
  parts: { gap: 22, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 32 },
  part: { gap: 10 },
  head: { flexDirection: "row", alignItems: "center", gap: 10 },
  words: { flex: 1, gap: 2 },
  hint: { color: colors.muted, fontSize: 13, lineHeight: 18, marginTop: 2 },
  warning: { color: colors.warning },
  nothing: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  centered: { textAlign: "center" },
});
