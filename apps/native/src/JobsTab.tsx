/**
 * The chat's background jobs, as the omp app's Jobs tab shows them: the running and
 * recent jobs (from the status hub, `A0.status`: the copy kept on the phone at once, then each change the server sends;
 * an older server's are read every second while shown, as omp emits no event for a job), each with its type, state and age; and
 * a job in full (its facts, command and output, read every second while it runs), with Stop job for the chat's own.
 * A subagent's task opens that agent.
 */
import { asSentence } from "@omp-app/contracts";
import type { JobDetail, JobList, JobRow } from "@omp-app/contracts/chat-host";
import { useEffect, useRef, useState } from "react";
import {
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useWaitProbe } from "../../ui/src/perf/waits";
import { useStatusSection } from "../../ui/src/status/useStatus";
import { fmtDuration } from "../../ui/src/vendor/collab-web/lib/format";
import type { NativeChat } from "./chat";
import { Icon } from "./chrome";
import { useWatched } from "./inView";
import { statusKeep } from "./statusKeep";
import { colors } from "./theme";

const READ_EVERY_MS = 1000;
const say = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);

const STATUS: Record<JobRow["status"], { said: string; dot: string }> = {
  running: { said: "Running", dot: colors.accent },
  completed: { said: "Done", dot: "#6fbf73" },
  failed: { said: "Failed", dot: colors.danger },
  cancelled: { said: "Canceled", dot: colors.muted },
};

const ageOf = (job: JobRow, now: number): string =>
  fmtDuration((job.endTime ?? now) - job.startTime);
const oneLine = (label: string): string => label.replace(/\s+/g, " ").trim();

export function JobsTab({
  chat,
  onAgent,
}: {
  chat: NativeChat;
  onAgent: (agentId: string) => void;
}) {
  const watched = useWatched();
  const [list, setList] = useState<JobList | null>(null);
  const [read, setRead] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [open, setOpen] = useState<string | null>(null);
  const threadId = chat.threadId;
  const hub = useStatusSection<JobList | null>(
    chat.client,
    threadId === null ? null : `chat:${threadId}`,
    "jobs",
    statusKeep,
  );
  const fromHub = hub.hub && threadId !== null;

  // From the hub: the kept copy at once, the server's when it comes; the clock ticks for the ages.
  useEffect(() => {
    if (!fromHub || hub.value === undefined) return;
    setList(hub.value);
    setRead(hub.live || hub.value !== null);
    setNow(Date.now());
  }, [fromHub, hub.value, hub.live]);
  useEffect(() => {
    if (!fromHub || !watched) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), READ_EVERY_MS);
    return () => clearInterval(timer);
  }, [fromHub, watched]);

  useEffect(() => {
    if (fromHub || !watched) return;
    let alive = true;
    // One read out at a time, as the web's Jobs panel: on a link where an answer takes 20 s, a read every second piled
    // up twenty at once and slowed every other call (a cross-border link, 2026-12-20).
    let reading = false;
    const readNow = () => {
      if (reading) return;
      reading = true;
      chat
        .jobs()
        .then(
          (jobs) => {
            if (!alive) return;
            setList(jobs);
            setRead(true);
            setProblem(null);
            setNow(Date.now());
          },
          (failure: unknown) => alive && setProblem(say(failure)),
        )
        .finally(() => {
          reading = false;
        });
    };
    void readNow();
    const timer = setInterval(() => void readNow(), READ_EVERY_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [chat, fromHub, watched]);

  /** The jobs Stop was pressed on, until the list says that they ended. */
  const [stopping, setStopping] = useState<ReadonlySet<string>>(new Set());
  const stop = (jobId: string) => {
    setStopping((was) => new Set(was).add(jobId));
    setProblem(null);
    chat.cancelJob(jobId).catch((failure: unknown) => {
      setStopping((was) => new Set([...was].filter((id) => id !== jobId)));
      setProblem(`Could not stop the job. ${asSentence(say(failure))}`);
    });
  };

  useWaitProbe(chat.client, "jobs: list", !read, "jobs");
  const jobs = [...(list?.running ?? []), ...(list?.recent ?? [])];
  const shown = jobs.find((job) => job.id === open);
  if (open !== null)
    return (
      <JobView
        chat={chat}
        jobId={open}
        row={shown ?? null}
        now={now}
        onBack={() => setOpen(null)}
      />
    );
  return (
    <View style={styles.tab}>
      {problem !== null ? <Text style={styles.problem}>{problem}</Text> : null}
      <Text style={styles.muted}>
        {list?.running.length ?? 0} running · {list?.recent.length ?? 0} recent
        {read ? "" : " · updating…"}
      </Text>
      {read && jobs.length === 0 ? (
        <View style={styles.empty}>
          <Text style={styles.text}>No background jobs</Text>
          <Text style={styles.muted}>
            Commands and subagent tasks that run in the background appear here.
          </Text>
        </View>
      ) : (
        jobs.map((job) => {
          const status = STATUS[job.status];
          return (
            <View key={job.id} style={styles.jobRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${oneLine(job.label)}: ${job.type}, ${status.said}, ${ageOf(job, now)}`}
                onPress={() =>
                  job.type === "task" && job.agentId !== undefined
                    ? onAgent(job.agentId)
                    : setOpen(job.id)
                }
                style={({ pressed }) => [styles.job, styles.grow, pressed && styles.pressed]}
              >
                <View style={styles.row}>
                  <View style={[styles.dot, { backgroundColor: status.dot }]} />
                  <Text
                    style={[styles.text, styles.grow, job.type !== "task" && styles.mono]}
                    numberOfLines={1}
                  >
                    {oneLine(job.label)}
                  </Text>
                </View>
                <Text style={styles.line}>
                  {job.type} · {status.said.toLowerCase()} · {ageOf(job, now)}
                </Text>
              </Pressable>
              {job.own && job.status === "running" ? (
                <Button
                  label={stopping.has(job.id) ? "Stopping…" : "Stop"}
                  accessibilityLabel={`Stop ${oneLine(job.label)}`}
                  disabled={stopping.has(job.id)}
                  onPress={() => stop(job.id)}
                />
              ) : null}
            </View>
          );
        })
      )}
    </View>
  );
}

function JobView({
  chat,
  jobId,
  row,
  now,
  onBack,
}: {
  chat: NativeChat;
  jobId: string;
  row: JobRow | null;
  now: number;
  onBack: () => void;
}) {
  const [detail, setDetail] = useState<JobDetail | null | undefined>(undefined);
  const [problem, setProblem] = useState<string | null>(null);
  const output = useRef<ScrollViewInstance>(null);
  const running = row?.status === "running";
  const watched = useWatched();
  useEffect(() => {
    let alive = true;
    let reading = false;
    const readNow = () => {
      if (reading) return;
      reading = true;
      chat
        .inspectJob(jobId)
        .then(
          (job) => alive && setDetail(job),
          (failure: unknown) => alive && setProblem(say(failure)),
        )
        .finally(() => {
          reading = false;
        });
    };
    void readNow();
    if (!running || !watched)
      return () => {
        alive = false;
      };
    const timer = setInterval(() => void readNow(), READ_EVERY_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [chat, jobId, running, watched]);
  useWaitProbe(chat.client, "jobs: a job", detail === undefined, "jobs");
  const status = row === null ? null : STATUS[row.status];
  return (
    <View style={styles.tab}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="All jobs"
        onPress={onBack}
        hitSlop={10}
      >
        <View style={styles.back}>
          <Icon name="chevron.left" size={14} color={colors.accent} />
          <Text style={styles.backText}>All jobs</Text>
        </View>
      </Pressable>
      {status === null ? null : <Text style={styles.title}>{status.said}</Text>}
      {row === null ? null : (
        <Text style={styles.muted}>
          {row.type} · {row.id} · {ageOf(row, now)}
        </Text>
      )}
      {detail === null ? (
        <Text style={styles.muted}>This job is no longer available.</Text>
      ) : detail === undefined ? (
        <Text style={styles.muted}>{problem ?? "Loading…"}</Text>
      ) : (
        <>
          {row?.agentId === undefined ? null : <Fact name="Agent" value={row.agentId} />}
          {detail.cwd === undefined ? null : <Fact name="Directory" value={detail.cwd} />}
          {detail.pids.length === 0 ? null : (
            <Fact name={detail.pids.length === 1 ? "PID" : "PIDs"} value={detail.pids.join(", ")} />
          )}
          {detail.exitCode === undefined ? null : (
            <Fact name="Exit code" value={String(detail.exitCode)} bad={detail.exitCode !== 0} />
          )}
          {detail.outputUrl === undefined && detail.artifactId === undefined ? null : (
            <Fact
              name="Full output"
              value={detail.outputUrl ?? `artifact://${detail.artifactId}`}
            />
          )}
          {row?.type === "task" || row?.type === "extension" ? null : (
            <Text style={[styles.code, styles.mono]} selectable>
              {detail.command ?? row?.label}
            </Text>
          )}
          <Text style={styles.label}>{detail.outputCut ? "Output (last 64 KiB)" : "Output"}</Text>
          <ScrollView
            automaticallyAdjustsScrollIndicatorInsets={false}
            ref={output}
            style={styles.output}
            onContentSizeChange={() => output.current?.scrollToEnd({ animated: false })}
          >
            <Text style={[styles.code, styles.mono]} selectable>
              {detail.output === undefined || detail.output === ""
                ? "No output yet."
                : detail.output}
            </Text>
          </ScrollView>
          {running && row?.own === true ? (
            <Button
              label="Stop job"
              danger
              onPress={() => {
                setProblem(null);
                chat.cancelJob(jobId).then(
                  (cancelled) => {
                    if (!cancelled) setProblem("This job is no longer running.");
                  },
                  (failure: unknown) => setProblem(say(failure)),
                );
              }}
            />
          ) : null}
          {problem === null ? null : <Text style={styles.problem}>{problem}</Text>}
        </>
      )}
    </View>
  );
}

function Fact({ name, value, bad = false }: { name: string; value: string; bad?: boolean }) {
  return (
    <View style={styles.fact}>
      <Text style={styles.factName}>{name}</Text>
      <Text style={[styles.factValue, bad && styles.problem]} selectable>
        {value}
      </Text>
    </View>
  );
}

function Button({
  label,
  accessibilityLabel = label,
  onPress,
  danger = false,
  disabled = false,
}: {
  label: string;
  accessibilityLabel?: string;
  onPress: () => void;
  danger?: boolean;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        danger && styles.danger,
        (pressed || disabled) && styles.pressed,
      ]}
    >
      <Text style={danger ? styles.problem : styles.text}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  tab: { gap: 8, paddingHorizontal: 16, paddingVertical: 12 },
  muted: { color: colors.muted, fontSize: 13 },
  text: { color: colors.text, fontSize: 15 },
  title: { color: colors.text, fontSize: 17, fontWeight: "600" },
  mono: { fontFamily: "Menlo", fontSize: 13 },
  problem: { color: colors.danger, fontSize: 13 },
  empty: { gap: 4, paddingVertical: 12 },
  jobRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  job: { gap: 2, paddingVertical: 6 },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  grow: { flex: 1 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  line: { color: colors.muted, fontSize: 13, paddingLeft: 15 },
  pressed: { opacity: 0.7 },
  back: { flexDirection: "row", alignItems: "center", gap: 4 },
  backText: { color: colors.accent, fontSize: 16 },
  fact: { flexDirection: "row", gap: 12 },
  factName: { width: 92, color: colors.muted, fontSize: 14 },
  factValue: { flex: 1, color: colors.text, fontSize: 14 },
  label: { color: colors.muted, fontSize: 13, marginTop: 4 },
  code: { color: colors.text, padding: 10, borderRadius: 10, backgroundColor: colors.surface },
  output: { maxHeight: 360 },
  button: {
    alignSelf: "flex-start",
    justifyContent: "center",
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 10,
    backgroundColor: colors.surface,
  },
  danger: { backgroundColor: "rgba(229,118,107,0.16)" },
});
