/**
 * The dashboard's Overview, as the web app's (`apps/ui/src/dashboard/Overview.tsx`, `StatsSummary.tsx`): what was
 * spent in 24 hours and 7 days, the tokens and failed requests of the last 24 hours, the running chats by what they
 * do, each usage window as a bar; then Statistics for 24 hours, 7 days or 30 days: the totals, the cost per hour or
 * day as columns, and the models by cost.
 */
import type { AppClient } from "@omp-app/client";
import {
  type RunningChat,
  StatsPort,
  type StatsRange,
  type StatsSummary,
} from "@omp-app/contracts";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { problemWords } from "../../../ui/src/dashboard/problems";
import {
  bucketWords,
  compact,
  costWords,
  dollars,
  durationWords,
  percent,
  requestWords,
  STATS_RANGES,
  whole,
} from "../../../ui/src/dashboard/words";
import { combinedShare, limitTone, resetsInWords } from "../../../ui/src/panels/usage/usage-words";
import { colors } from "../theme";
import { Bar, useLimits } from "../UsageTab";
import { Dot, Heading, kit, STATE_COLOR, seriesColor } from "./kit";

const LATER = "omp's statistics in brief come with the next server update.";

/**
 * omp's statistics for `range`, read when shown (the first read can take omp a minute). Another range keeps the last
 * numbers on screen, as `reading`, until its own arrive: emptied meanwhile, the page grew shorter under the reader and
 * jumped (owner's phone, 2026-12-04). `of` is the range the numbers shown are for.
 */
function useStats(
  client: AppClient,
  range: StatsRange,
): {
  summary: StatsSummary | null;
  of: StatsRange | null;
  reading: boolean;
  problem: string | null;
} {
  const [read, setRead] = useState<{ summary: StatsSummary; of: StatsRange } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    setProblem(null);
    client
      .port(StatsPort)
      .summary({ range })
      .then(
        (summary) => active && setRead({ summary, of: range }),
        (failure: unknown) =>
          active && setProblem(problemWords(failure, LATER, "read omp's statistics")),
      );
    return () => {
      active = false;
    };
  }, [client, range]);
  return {
    summary: read?.summary ?? null,
    of: read?.of ?? null,
    reading: problem === null && read?.of !== range,
    problem,
  };
}

export function OverviewPart({
  client,
  running,
}: {
  client: AppClient;
  running: readonly RunningChat[];
}) {
  const today = useStats(client, "24h").summary;
  const week = useStats(client, "7d").summary;
  const { result: limits, now } = useLimits(client);
  const failed = today?.totals.errorRate ?? 0;
  const byState = (state: RunningChat["state"]) =>
    running.filter((chat) => chat.state === state).length;
  return (
    <View style={kit.part}>
      <View style={styles.tiles}>
        <Tile
          name="Spent in 24 hours"
          value={today === null ? "…" : dollars.format(today.totals.cost)}
          note={today === null ? "Reading omp's statistics" : requestWords(today.totals.requests)}
          color={colors.accent}
        />
        <Tile
          name="Spent in 7 days"
          value={week === null ? "…" : dollars.format(week.totals.cost)}
          note={week === null ? "" : requestWords(week.totals.requests)}
        />
        <Tile
          name="Tokens in 24 hours"
          value={
            today === null
              ? "…"
              : compact.format(
                  today.totals.inputTokens +
                    today.totals.cacheReadTokens +
                    today.totals.outputTokens,
                )
          }
          note={today === null ? "" : `${percent.format(today.totals.cacheRate)} from the cache`}
        />
        <Tile
          name="Failed in 24 hours"
          value={today === null ? "…" : percent.format(failed)}
          note={
            today === null
              ? ""
              : `${whole.format(today.totals.failed)} of ${requestWords(today.totals.requests)}`
          }
          color={failed >= 0.05 ? colors.danger : failed > 0 ? colors.warning : colors.text}
        />
      </View>
      <View style={kit.card} accessibilityLabel="Chats by what they do">
        <Text style={styles.tileName}>Chats running</Text>
        <Text style={styles.tileValue}>{running.length}</Text>
        {(
          [
            ["working", "working"],
            ["waiting", "wait for you"],
            ["paused", "paused"],
            ["idle", "idle"],
          ] as const
        ).map(([state, words]) => (
          <View key={state} style={kit.row}>
            <Dot color={STATE_COLOR[state]} />
            <Text style={kit.muted}>
              {byState(state)} {words}
            </Text>
          </View>
        ))}
      </View>
      {limits?.state === "ready" && limits.providers.length > 0 ? (
        <View style={kit.card}>
          <Text style={styles.tileName}>Usage windows</Text>
          {limits.providers.flatMap((provider) =>
            provider.windows.map((window) => {
              const used = combinedShare(window)?.percent ?? window.usedPercent;
              const known = Number.isFinite(used);
              return (
                <View
                  key={`${provider.providerId}-${window.label}`}
                  style={styles.window}
                  accessibilityLabel={`${provider.providerId} ${window.label}: ${known ? `${Math.round(used)}%` : "unknown"}, ${resetsInWords(window.resetsAt, now)}`}
                >
                  <View style={kit.row}>
                    <Text style={[kit.text, kit.grow]} numberOfLines={1}>
                      {provider.providerId} · {window.label}
                    </Text>
                    <Text style={kit.text}>{known ? `${Math.round(used)}%` : "?"}</Text>
                  </View>
                  <Bar percent={known ? used : 0} tone={limitTone(used)} />
                  <Text style={kit.note}>{resetsInWords(window.resetsAt, now)}</Text>
                </View>
              );
            }),
          )}
        </View>
      ) : null}
      <Statistics client={client} />
    </View>
  );
}

function Tile({
  name,
  value,
  note,
  color,
}: {
  name: string;
  value: string;
  note: string;
  color?: string;
}) {
  return (
    <View
      style={[kit.card, styles.tile]}
      accessibilityLabel={`${name}: ${value}${note === "" ? "" : `, ${note}`}`}
    >
      <Text style={styles.tileName}>{name}</Text>
      <Text style={[styles.tileValue, color === undefined ? null : { color }]}>{value}</Text>
      <Text style={kit.note}>{note}</Text>
    </View>
  );
}

/** omp's statistics for a span: its totals, the cost of each hour or day, and the models that cost the most. */
function Statistics({ client }: { client: AppClient }) {
  const [range, setRange] = useState<StatsRange>("24h");
  const { summary, of, reading, problem } = useStats(client, range);
  // The words follow the numbers shown: another range's keep their own until the new ones arrive.
  const shown = of ?? range;
  const chosen = STATS_RANGES.find((each) => each.id === shown) ?? STATS_RANGES[0];
  const highest = Math.max(0, ...(summary?.buckets.map((bucket) => bucket.cost) ?? []));
  const peak = summary?.buckets.find((bucket) => bucket.cost === highest);
  const topModel = Math.max(0, ...(summary?.models.map((model) => model.cost) ?? []));
  return (
    <>
      <Heading>Statistics</Heading>
      <View style={styles.ranges} accessibilityLabel="Over the last">
        {STATS_RANGES.map((each) => (
          <Pressable
            key={each.id}
            accessibilityRole="button"
            accessibilityState={{ selected: each.id === range }}
            onPress={() => setRange(each.id)}
            style={[styles.range, each.id === range && styles.rangeOn]}
          >
            <Text style={[kit.muted, each.id === range && styles.rangeOnText]}>{each.label}</Text>
          </Pressable>
        ))}
      </View>
      {problem !== null ? <Text style={kit.problem}>{problem}</Text> : null}
      {summary === null ? (
        problem === null ? (
          <Text style={kit.muted}>
            Reading omp's statistics… The first time, omp reads every chat: it can take a minute.
          </Text>
        ) : null
      ) : (
        <>
          <View style={[styles.figures, reading && styles.reading]} accessibilityLabel="Totals">
            <Figure name="Requests" value={whole.format(summary.totals.requests)} />
            <Figure name="Cost" value={costWords(summary.totals.cost)} />
            <Figure
              name="Tokens in / out"
              value={`${compact.format(summary.totals.inputTokens + summary.totals.cacheReadTokens)} / ${compact.format(summary.totals.outputTokens)}`}
            />
            <Figure name="Read from the cache" value={percent.format(summary.totals.cacheRate)} />
            <Figure name="Failed" value={percent.format(summary.totals.errorRate)} />
            <Figure name="A reply takes" value={durationWords(summary.totals.averageDuration)} />
          </View>
          {summary.buckets.length > 0 && chosen !== undefined ? (
            <View
              style={[kit.card, reading && styles.reading]}
              accessibilityLabel={
                peak === undefined || highest === 0
                  ? `Cost per ${chosen.per} over the last ${chosen.label}: nothing spent`
                  : `Cost per ${chosen.per} over the last ${chosen.label}; the most, ${costWords(highest)}, ${bucketWords(peak.at, shown)}`
              }
            >
              <View style={styles.columns}>
                {summary.buckets.map((bucket) => (
                  <View key={bucket.at} style={styles.column}>
                    <View
                      style={[
                        styles.columnFill,
                        { height: highest === 0 ? 0 : Math.max(2, (bucket.cost / highest) * 110) },
                      ]}
                    />
                  </View>
                ))}
              </View>
              <View style={kit.row}>
                <Text style={[kit.note, kit.grow]}>
                  {bucketWords(summary.buckets[0]?.at ?? 0, shown)}
                </Text>
                <Text style={kit.note}>{bucketWords(summary.buckets.at(-1)?.at ?? 0, shown)}</Text>
              </View>
              <Text style={kit.note}>
                {shown === "24h"
                  ? `Cost per hour; the most, ${costWords(highest)}.`
                  : `Cost per day, the days from midnight UTC, as omp counts them; the most, ${costWords(highest)}.`}
              </Text>
            </View>
          ) : null}
          {summary.models.length > 0 ? (
            <View style={[kit.card, reading && styles.reading]} accessibilityLabel="Models by cost">
              <Text style={styles.tileName}>Models by cost</Text>
              {summary.models.map((model, index) => (
                <View key={`${model.provider}/${model.model}`} style={styles.model}>
                  <View style={kit.row}>
                    <Text style={[kit.text, kit.grow]} numberOfLines={1}>
                      {model.model}
                    </Text>
                    <Text style={kit.muted}>{requestWords(model.requests)}</Text>
                    <Text style={kit.text}>{costWords(model.cost)}</Text>
                  </View>
                  <View style={styles.modelTrack}>
                    <View
                      style={{
                        height: 4,
                        borderRadius: 2,
                        width: `${topModel === 0 ? 0 : (model.cost / topModel) * 100}%`,
                        backgroundColor: seriesColor(index),
                      }}
                    />
                  </View>
                </View>
              ))}
            </View>
          ) : null}
        </>
      )}
    </>
  );
}

function Figure({ name, value }: { name: string; value: string }) {
  return (
    <View style={styles.figure}>
      <Text style={kit.note}>{name}</Text>
      <Text style={kit.text}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  tiles: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  tile: { flexBasis: "47%", flexGrow: 1, gap: 2 },
  tileName: { color: colors.muted, fontSize: 13, fontWeight: "600" },
  tileValue: { color: colors.text, fontSize: 22, fontWeight: "700", fontVariant: ["tabular-nums"] },
  window: { gap: 4 },
  ranges: { flexDirection: "row", gap: 6 },
  /** Another range's numbers, shown dimmed while the chosen one is read. */
  reading: { opacity: 0.5 },
  range: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: colors.surface,
  },
  rangeOn: { backgroundColor: colors.border },
  rangeOnText: { color: colors.text },
  figures: { flexDirection: "row", flexWrap: "wrap", rowGap: 10 },
  figure: { flexBasis: "50%", gap: 2 },
  columns: { flexDirection: "row", alignItems: "flex-end", height: 112, gap: 2 },
  column: { flex: 1, justifyContent: "flex-end" },
  columnFill: { backgroundColor: colors.accent, borderTopLeftRadius: 2, borderTopRightRadius: 2 },
  model: { gap: 4 },
  modelTrack: { height: 4, borderRadius: 2, backgroundColor: colors.border, overflow: "hidden" },
});
