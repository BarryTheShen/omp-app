/**
 * The dashboard's Overview, as the web app's (`apps/ui/src/dashboard/Overview.tsx`, `StatsSummary.tsx`): what was
 * spent in 24 hours and 7 days, the tokens and failed requests of the last 24 hours, the running chats by what they
 * do, each usage window as a bar; then Statistics for 24 hours, 7 days or 30 days: the totals, the cost per hour or
 * day as columns, and the models by cost, with omp's own page of them opened through a share.
 */
import type { AppClient } from "@omp-app/client";
import { asSentence, type RunningChat, type StatsRange } from "@omp-app/contracts";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useLimits, useOtherAccounts } from "../../../ui/src/dashboard/limits";
import { useStats } from "../../../ui/src/dashboard/stats";
import {
  axisWords,
  bucketWords,
  compact,
  costWords,
  countedOnly,
  durationWords,
  percent,
  requestWords,
  STATS_RANGES,
  whole,
} from "../../../ui/src/dashboard/words";
import { combinedShare, limitTone, resetsInWords } from "../../../ui/src/panels/usage/usage-words";
import { canShare, shareStats, stopShare, useShares } from "../pageShares";
import { sayFailure } from "../panelReads";
import { SharedRow } from "../SharedRow";
import { colors } from "../theme";
import { Bar } from "../UsageTab";
import { Button, Dot, Heading, kit, STATE_COLOR, seriesColor } from "./kit";

export function OverviewPart({
  client,
  running,
}: {
  client: AppClient;
  running: readonly RunningChat[];
}) {
  const today = useStats(client, "24h").summary;
  const week = useStats(client, "7d").summary;
  const { result: limits, now } = useLimits(client, "dashboard");
  const others = useOtherAccounts(client);
  const accounts = [
    ...(limits?.state === "ready"
      ? limits.providers.map(({ providerId, windows }) => ({ name: providerId, windows }))
      : []),
    ...others.flatMap(({ name, providers }) =>
      providers.map(({ providerId, windows }) => ({ name: `${name} · ${providerId}`, windows })),
    ),
  ];
  const failed = today?.totals.errorRate ?? 0;
  const only = countedOnly(client.harnesses);
  const byState = (state: RunningChat["state"]) =>
    running.filter((chat) => chat.state === state).length;
  return (
    <View style={kit.part}>
      <View style={styles.tiles}>
        <Tile
          name="Spent in 24 hours"
          value={today === null ? "…" : costWords(today.totals.cost)}
          note={today === null ? "Reading the statistics" : requestWords(today.totals.requests)}
          color={colors.accent}
        />
        <Tile
          name="Spent in 7 days"
          value={week === null ? "…" : costWords(week.totals.cost)}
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
      {only === null ? null : <Text style={kit.note}>{only}</Text>}
      <View style={kit.card} accessibilityLabel="Chats by state">
        <Text style={styles.tileName}>Chats running</Text>
        <Text style={styles.tileValue}>{running.length}</Text>
        {(
          [
            ["working", "working"],
            ["waiting", "waiting for you"],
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
      {accounts.length > 0 ? (
        <View style={kit.card}>
          <Text style={styles.tileName}>Usage windows</Text>
          {accounts.flatMap(({ name, windows }) =>
            windows.map((window) => {
              const used = combinedShare(window)?.percent ?? window.usedPercent;
              const known = Number.isFinite(used);
              return (
                <View
                  key={`${name}-${window.label}`}
                  style={styles.window}
                  accessibilityLabel={`${name} ${window.label}: ${known ? `${Math.round(used)}%` : "unknown"}, ${resetsInWords(window.resetsAt, now)}`}
                >
                  <View style={kit.row}>
                    <Text style={[kit.text, kit.grow]} numberOfLines={1}>
                      {name} · {window.label}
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
            Reading the statistics… The first time every chat is read: it can take a minute.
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
            <Figure name="Cache read" value={percent.format(summary.totals.cacheRate)} />
            <Figure name="Failed" value={percent.format(summary.totals.errorRate)} />
            <Figure
              name="Average reply time"
              value={durationWords(summary.totals.averageDuration)}
            />
          </View>
          {summary.buckets.length > 0 && chosen !== undefined ? (
            <View
              style={[kit.card, reading && styles.reading]}
              accessibilityLabel={
                peak === undefined || highest === 0
                  ? `Cost per ${chosen.per} over the last ${chosen.label}, nothing spent`
                  : `Cost per ${chosen.per} over the last ${chosen.label}. The highest was ${costWords(highest)}, ${bucketWords(peak.at, shown)}`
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
                  {axisWords(summary.buckets[0]?.at ?? 0, 0, shown)}
                </Text>
                <Text style={kit.note}>{axisWords(summary.buckets.at(-1)?.at ?? 0, 1, shown)}</Text>
              </View>
              <Text style={kit.note}>
                {shown === "24h"
                  ? `Cost per hour. The highest was ${costWords(highest)}.`
                  : `Cost per day, the days from midnight UTC; the most, ${costWords(highest)}.`}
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
      <StatisticsPage client={client} />
    </>
  );
}

/** omp's own page of its statistics (tools, errors, traces), started and shared at a tap; nothing where shares are not. */
function StatisticsPage({ client }: { client: AppClient }) {
  const [list, read] = useShares(client, true);
  const [made, setMade] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  if (!canShare(list)) return null;
  // One that ended (its service stopped, or it was stopped in Ports) is out of the list.
  const share = list.shares.find((each) => each.id === made);
  const start = (): void => {
    setStarting(true);
    setProblem(null);
    void shareStats(client).then((shared) => {
      setStarting(false);
      if (typeof shared === "string") setProblem(shared);
      else setMade(shared.id);
      read();
    });
  };
  return (
    <View style={styles.page}>
      {share === undefined ? (
        <View style={kit.row}>
          <Button
            label={starting ? "Starting the statistics…" : "Show the statistics"}
            disabled={starting}
            onPress={start}
          />
        </View>
      ) : (
        <SharedRow
          key={share.id}
          client={client}
          share={share}
          openLabel="Open the statistics"
          onStop={() =>
            void stopShare(client, share).then(read, (failure: unknown) =>
              setProblem(`Could not stop sharing. ${asSentence(sayFailure(failure))}`),
            )
          }
          onEnded={read}
        />
      )}
      {problem === null ? null : (
        <Text style={kit.problem} accessibilityLiveRegion="polite">
          {problem}
        </Text>
      )}
    </View>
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
  page: { gap: 6 },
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
