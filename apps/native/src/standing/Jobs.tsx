/** An agent's jobs on its page: the open ones first, then the last ones done, each with its state, who gave it and its cost. */
import type { AgentJob } from "@omp-app/contracts";
import { memo, type ReactNode, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { JobOnItsWay } from "../../../ui/src/standing/useAgents";
import { isOpen, jobsInOrder, stateWords, whyWords } from "../../../ui/src/standing/words";
import { fmtCost } from "../../../ui/src/vendor/collab-web/lib/format";
import { Icon } from "../chrome";
import { Button, kit } from "../dashboard/kit";
import { useMinutes } from "../inView";
import { useLatest } from "../latest";
import { colors } from "../theme";
import { AgentSign } from "./AgentLines";
import { useSaid } from "./useSaid";

/** The jobs its page shows before all of them. */
const JOBS_SHOWN = 8;

export const Jobs = memo(function Jobs({
  jobs,
  onItsWay,
  stopping,
  onOpen,
  onStop,
}: {
  jobs: readonly AgentJob[];
  /** Given here, and not answered by the server yet. */
  onItsWay: readonly JobOnItsWay[];
  /** Those whose Stop was pressed. */
  stopping: ReadonlySet<string>;
  onOpen: (job: AgentJob) => void;
  onStop: (job: string) => Promise<void>;
}) {
  const now = useMinutes() * 60_000;
  const [all, setAll] = useState(false);
  const [problem, act] = useSaid();
  const stop = useLatest((job: string) => void act(onStop(job)));
  const ordered = jobsInOrder(jobs);
  const shown = all ? ordered : ordered.slice(0, JOBS_SHOWN);
  if (ordered.length === 0 && onItsWay.length === 0)
    return <Text style={kit.muted}>None yet.</Text>;
  return (
    <>
      <View style={styles.list}>
        {onItsWay.map(({ call, title }) => (
          <View
            key={call}
            accessible
            accessibilityLabel={`${title}, on its way`}
            style={styles.line}
          >
            <View style={styles.job}>
              <Sign>
                <AgentSign mark="waiting" />
              </Sign>
              <View style={styles.words}>
                <Text style={[styles.title, styles.muted]} numberOfLines={1}>
                  {title}
                </Text>
                <Text style={styles.state}>On its way</Text>
              </View>
            </View>
          </View>
        ))}
        {shown.map((job) => (
          <JobRow
            key={job.id}
            job={job}
            state={stopping.has(job.id) ? "Stopping" : stateWords(job, now)}
            stopping={stopping.has(job.id)}
            onOpen={onOpen}
            onStop={stop}
          />
        ))}
      </View>
      {ordered.length > shown.length ? (
        <View style={styles.more}>
          <Button label={`All ${ordered.length}`} onPress={() => setAll(true)} />
        </View>
      ) : null}
      {problem === null ? null : <Text style={kit.problem}>{problem}</Text>}
    </>
  );
});

const JobRow = memo(function JobRow({
  job,
  state,
  stopping,
  onOpen,
  onStop,
}: {
  job: AgentJob;
  /** How it stands, in words. */
  state: string;
  stopping: boolean;
  onOpen: (job: AgentJob) => void;
  onStop: (job: string) => void;
}) {
  const cost = job.spent > 0 ? fmtCost(job.spent) : null;
  const words = [state, whyWords(job)].join(" · ");
  return (
    <View style={styles.line}>
      <Pressable
        // One that never began has no thread to open.
        disabled={job.thread === null}
        accessibilityRole={job.thread === null ? "text" : "button"}
        accessibilityLabel={[job.title, words, ...(cost === null ? [] : [cost])].join(", ")}
        onPress={() => onOpen(job)}
        style={({ pressed }) => [styles.job, pressed && styles.pressed]}
      >
        <JobSign job={job} />
        <View style={styles.words}>
          <Text style={styles.title} numberOfLines={1}>
            {job.title}
          </Text>
          <Text
            style={[
              styles.state,
              job.state === "asks" && !stopping && styles.asks,
              job.state === "failed" && styles.failed,
            ]}
            numberOfLines={job.problem === null ? 1 : 3}
          >
            {words}
          </Text>
        </View>
        {cost === null ? null : <Text style={styles.cost}>{cost}</Text>}
      </Pressable>
      {isOpen(job) && !stopping ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Stop ${job.title}`}
          onPress={() => onStop(job.id)}
          style={({ pressed }) => [styles.stop, pressed && styles.pressed]}
        >
          <Icon name="stop.circle" size={20} color={colors.muted} />
        </Pressable>
      ) : null}
    </View>
  );
});

const Sign = ({ children }: { children: ReactNode }) => <View style={styles.sign}>{children}</View>;

function JobSign({ job: { state } }: { job: AgentJob }) {
  return (
    <Sign>
      {state === "done" ? (
        <Icon name="checkmark" size={12} color={colors.muted} />
      ) : state === "failed" ? (
        <Icon name="xmark" size={12} color={colors.danger} />
      ) : state === "stopped" ? (
        <Icon name="stop.circle" size={14} color={colors.muted} />
      ) : (
        <AgentSign mark={state} />
      )}
    </Sign>
  );
}

const styles = StyleSheet.create({
  list: { marginHorizontal: -8 },
  line: { flexDirection: "row", alignItems: "center", minHeight: 52 },
  job: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "stretch",
    gap: 10,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 10,
  },
  pressed: { backgroundColor: colors.surface, opacity: 0.8 },
  sign: { width: 18, alignItems: "center" },
  words: { flex: 1, gap: 2 },
  title: { color: colors.text, fontSize: 16 },
  muted: { color: colors.muted },
  state: { color: colors.muted, fontSize: 13 },
  asks: { color: colors.warning },
  failed: { color: colors.danger },
  cost: { color: colors.muted, fontSize: 13, fontVariant: ["tabular-nums"] },
  stop: { width: 44, height: 44, alignItems: "center", justifyContent: "center", borderRadius: 10 },
  more: { alignItems: "flex-start" },
});
