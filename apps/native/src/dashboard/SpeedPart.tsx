/**
 * The dashboard's Speed, as the web app's (`apps/ui/src/dashboard/SpeedSection.tsx`): how many slow moments you could
 * notice in a minute of use, by day or by version, whose they were, and what they were, down to what the app did around
 * one.
 */
import type { AppClient } from "@omp-app/client";
import type { MomentBlame, MomentTold } from "@omp-app/contracts";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { begun, moment } from "../../../ui/src/clock";
import {
  amountWords,
  BLAMES,
  deviceWords,
  kindWords,
  labelEvery,
  labelledBars,
  type SpeedBar,
  speedBars,
  speedHeadline,
  stepTime,
  stepWords,
  useRecentMoments,
  useSpeed,
  whyWords,
} from "../../../ui/src/dashboard/speed";
import { Icon } from "../chrome";
import { Segments } from "../settings/app/kit";
import { colors } from "../theme";
import { Heading, kit, seriesColor } from "./kit";

/** Whose a slow moment was, as a colour: one not known is no one's, so it is grey. */
const blameColor = (id: MomentBlame, index: number): string =>
  id === "unexplained" ? colors.muted : seriesColor(index);

/** The tallest bar. */
const HIGHEST = 96;
const BY = [
  { value: "day", label: "By day" },
  { value: "version", label: "By version" },
] as const;

export function SpeedPart({ client }: { client: AppClient }) {
  const [device, setDevice] = useState<string | undefined>(undefined);
  const [by, setBy] = useState<"day" | "version">("day");
  const [picked, setPicked] = useState<string | null>(null);
  const { summary, problem } = useSpeed(client, device);
  const shown = summary?.device ?? null;
  const bars = summary === null ? [] : speedBars(summary, by, Date.now());
  const chosen =
    bars.find((bar) => bar.key === picked && bar.used) ?? bars.findLast((bar) => bar.used);
  const headline = summary === null ? null : speedHeadline(summary, Date.now());
  return (
    <View style={kit.part}>
      <Heading>Speed</Heading>
      <Text style={kit.note}>
        The slow moments you could notice in the app, for each minute you used it: long waits,
        stutters, things that moved by themselves. Zero is the goal.
      </Text>
      {problem === null ? null : <Text style={kit.problem}>{problem}</Text>}
      {summary === null && problem === null ? <Text style={kit.muted}>Reading…</Text> : null}
      {summary !== null && shown === null ? (
        <Text style={kit.muted}>Nothing yet: your apps count from their next use.</Text>
      ) : null}
      {summary === null || shown === null || headline === null ? null : (
        <>
          {summary.devices.length < 2 ? null : (
            <Segments
              label="Which app"
              choices={summary.devices.map((each) => ({
                value: each.device,
                label: deviceWords(each.device),
              }))}
              chosen={shown}
              onPick={(next) => {
                setDevice(next);
                setPicked(null);
              }}
            />
          )}
          <View style={kit.card}>
            <Text style={kit.text}>
              <Text style={styles.rate}>{headline.rate}</Text> {headline.words}
            </Text>
            <Bars bars={bars} chosen={chosen?.key ?? null} onChoose={setPicked} />
            {chosen === undefined ? null : <Text style={kit.note}>{chosen.words}</Text>}
            <View style={styles.legend} accessibilityLabel="Whose they were">
              {BLAMES.map((blame, index) => (
                <View key={blame.id} style={styles.blame}>
                  <View style={[styles.swatch, { backgroundColor: blameColor(blame.id, index) }]} />
                  <Text style={kit.note}>{blame.label}</Text>
                </View>
              ))}
            </View>
          </View>
          <Segments
            label="A bar for each"
            choices={BY}
            chosen={by}
            onPick={(next) => {
              setBy(next);
              setPicked(null);
            }}
          />
          {summary.kinds.length === 0 ? null : (
            <>
              <Heading>What it was</Heading>
              <Text style={kit.note}>Tap one to see what happened.</Text>
            </>
          )}
          {summary.kinds.map((kind) => (
            <Kind key={`${shown} ${kind.name}`} client={client} device={shown} kind={kind} />
          ))}
        </>
      )}
    </View>
  );
}

/** A bar a day or a version, as high as its slow moments in a minute of use, coloured by whose they were. */
function Bars({
  bars,
  chosen,
  onChoose,
}: {
  bars: readonly SpeedBar[];
  chosen: string | null;
  onChoose: (key: string) => void;
}) {
  const highest = Math.max(...bars.map((bar) => bar.rate ?? 0), 0.1);
  const [width, setWidth] = useState<number | null>(null);
  const every = width === null ? null : labelEvery(width, bars.length);
  const labelled = labelledBars(bars, chosen, every);
  return (
    <View style={styles.bars} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      {bars.map((bar) => (
        <Pressable
          key={bar.key}
          accessibilityRole="button"
          accessibilityLabel={bar.words}
          accessibilityState={{ selected: bar.key === chosen, disabled: !bar.used }}
          disabled={!bar.used}
          onPress={() => onChoose(bar.key)}
          style={styles.bar}
        >
          <Text
            style={[styles.small, bar.against === "worse" && styles.worse]}
            numberOfLines={1}
            allowFontScaling={false}
          >
            {bar.rateWords}
          </Text>
          <View
            style={[
              styles.stack,
              { height: Math.max(bar.used ? 2 : 0, ((bar.rate ?? 0) / highest) * HIGHEST) },
              bar.key !== chosen && styles.unchosen,
            ]}
          >
            {BLAMES.map(({ id }, index) => (
              <View
                key={id}
                style={{ flexGrow: bar.blames[id], backgroundColor: blameColor(id, index) }}
              />
            ))}
          </View>
          <View style={styles.foot}>
            {labelled.has(bar.key) ? (
              <Text
                style={[styles.small, styles.day, bar.key === chosen && styles.chosen]}
                numberOfLines={1}
                allowFontScaling={false}
              >
                {bar.label}
              </Text>
            ) : null}
          </View>
        </Pressable>
      ))}
    </View>
  );
}

/** A kind of slow moment: how often, its worst, whose; opened, its newest ones. */
function Kind({
  client,
  device,
  kind,
}: {
  client: AppClient;
  device: string;
  kind: NonNullable<ReturnType<typeof useSpeed>["summary"]>["kinds"][number];
}) {
  const [open, setOpen] = useState(false);
  return (
    <View style={kit.card}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((was) => !was)}
        style={styles.kind}
      >
        <View style={kit.row}>
          <Text style={[kit.text, kit.grow]}>{kindWords(kind.name)}</Text>
          <Icon name={open ? "chevron.down" : "chevron.right"} size={12} color={colors.muted} />
        </View>
        <View style={kit.row}>
          <Text style={[kit.note, kit.grow]}>
            {kind.count} {kind.count === 1 ? "time" : "times"}
            {kind.worst === 0
              ? ""
              : `, usually ${amountWords(kind.typical, kind.unit)}, worst ${amountWords(kind.worst, kind.unit)}`}
          </Text>
          <View style={styles.share}>
            {BLAMES.map(({ id }, index) => (
              <View
                key={id}
                style={{ flexGrow: kind.blames[id], backgroundColor: blameColor(id, index) }}
              />
            ))}
          </View>
        </View>
      </Pressable>
      {open ? <Recent client={client} device={device} name={kind.name} /> : null}
    </View>
  );
}

function Recent({ client, device, name }: { client: AppClient; device: string; name: string }) {
  const { moments, problem } = useRecentMoments(client, device, name);
  if (moments === null) return <Text style={kit.muted}>{problem ?? "Reading…"}</Text>;
  return (
    <>
      {moments.map((told, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: two moments may begin in the same instant
        <Told key={`${told.at}-${index}`} told={told} />
      ))}
    </>
  );
}

/** One slow moment: when, how long and why; opened, what the app did around it. */
function Told({ told }: { told: MomentTold }) {
  const [open, setOpen] = useState(false);
  return (
    <View style={styles.told}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((was) => !was)}
        style={styles.kind}
      >
        <View style={kit.row}>
          <Text style={[kit.note, kit.grow]}>{begun(moment(told.at))}</Text>
          <Text style={kit.text}>{amountWords(told.amount, told.unit)}</Text>
        </View>
        <Text style={kit.muted}>{whyWords(told.why)}</Text>
      </Pressable>
      {open
        ? told.steps.map((step, index) => (
            // A recording's steps have no name of their own, and never change.
            // biome-ignore lint/suspicious/noArrayIndexKey: see above
            <View key={index} style={styles.step}>
              <Text style={[kit.note, styles.when]}>{stepTime(step.at)}</Text>
              <Text style={[kit.note, kit.grow, styles.did]}>{stepWords(step)}</Text>
            </View>
          ))
        : null}
    </View>
  );
}

const styles = StyleSheet.create({
  rate: { fontSize: 26, fontWeight: "700", fontVariant: ["tabular-nums"] },
  bars: { flexDirection: "row", alignItems: "flex-end", gap: 2, marginTop: 8 },
  bar: { flex: 1, alignItems: "center", justifyContent: "flex-end", gap: 3, minHeight: 60 },
  small: { color: colors.muted, fontSize: 10, fontVariant: ["tabular-nums"] },
  worse: { color: colors.danger, fontWeight: "700" },
  stack: {
    alignSelf: "stretch",
    marginHorizontal: 1,
    flexDirection: "column-reverse",
    overflow: "hidden",
    borderTopLeftRadius: 3,
    borderTopRightRadius: 3,
  },
  unchosen: { opacity: 0.6 },
  foot: {
    alignSelf: "stretch",
    height: 18,
    alignItems: "center",
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  // Wider than its bar: the days beside it say nothing.
  day: { width: 44, textAlign: "center", marginTop: 3 },
  chosen: { color: colors.text, fontWeight: "600" },
  legend: { flexDirection: "row", flexWrap: "wrap", columnGap: 12, rowGap: 4 },
  blame: { flexDirection: "row", alignItems: "center", gap: 5 },
  swatch: { width: 8, height: 8, borderRadius: 2 },
  kind: { gap: 4, minHeight: 40, justifyContent: "center" },
  share: { flexDirection: "row", width: 56, height: 6, borderRadius: 3, overflow: "hidden" },
  told: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, paddingTop: 4 },
  step: { flexDirection: "row", gap: 8, paddingVertical: 1 },
  when: { width: 52, textAlign: "right", fontVariant: ["tabular-nums"] },
  did: { color: colors.text },
});
