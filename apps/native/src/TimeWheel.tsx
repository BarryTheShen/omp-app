/**
 * A day and a time on three wheels, as iOS's own date picker draws them (the app has no native one): a flick turns a
 * wheel, and it stops with a row in the middle. VoiceOver turns one with a swipe up or down.
 */
import { useRef } from "react";
import {
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { clockAt, day, weekday } from "../../ui/src/clock";
import { colors } from "./theme";

const ROW = 40;
/** Rows above and below the one in the middle. */
const AROUND = 2;
const DAYS = 60;
const HOURS = Array.from({ length: 24 }, (_, hour) => clockAt(hour).replace(/:00/, ""));
const MINUTES = Array.from({ length: 12 }, (_, at) => String(at * 5).padStart(2, "0"));

const startOf = (ms: number): Date => {
  const at = new Date(ms);
  at.setHours(0, 0, 0, 0);
  return at;
};

const dayOn = (from: Date, days: number): Date => {
  const at = new Date(from);
  at.setDate(at.getDate() + days);
  return at;
};

export function TimeWheel({
  value,
  onChange,
}: {
  /** Epoch ms, to the minute. */
  value: number;
  onChange: (value: number) => void;
}) {
  const today = useRef(startOf(Date.now())).current;
  const at = new Date(value);
  const days = Math.max(
    0,
    Math.min(
      DAYS - 1,
      Math.round((startOf(value).getTime() - today.getTime()) / (24 * 60 * 60_000)),
    ),
  );
  const set = (nextDay: number, hour: number, minute: number): void => {
    const next = dayOn(today, nextDay);
    next.setHours(hour, minute, 0, 0);
    onChange(next.getTime());
  };
  const minute = Math.floor(at.getMinutes() / 5);
  return (
    <View style={styles.wheels}>
      <View style={styles.band} pointerEvents="none" />
      <Wheel
        label="Day"
        wide
        rows={Array.from({ length: DAYS }, (_, each) => {
          const on = dayOn(today, each);
          return each === 0
            ? "Today"
            : each === 1
              ? "Tomorrow"
              : `${weekday(on)}, ${day(on, today.getTime())}`;
        })}
        at={days}
        onAt={(next) => set(next, at.getHours(), at.getMinutes())}
      />
      <Wheel
        label="Hour"
        rows={HOURS}
        at={at.getHours()}
        onAt={(next) => set(days, next, at.getMinutes())}
      />
      <Wheel
        label="Minute"
        rows={MINUTES}
        at={minute}
        onAt={(next) => set(days, at.getHours(), next * 5)}
      />
    </View>
  );
}

function Wheel({
  label,
  rows,
  at,
  onAt,
  wide = false,
}: {
  label: string;
  rows: readonly string[];
  at: number;
  onAt: (at: number) => void;
  wide?: boolean;
}) {
  const view = useRef<ScrollViewInstance>(null);
  const first = useRef({ x: 0, y: at * ROW }).current;
  const stopped = ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>): void => {
    const next = Math.max(
      0,
      Math.min(rows.length - 1, Math.round(nativeEvent.contentOffset.y / ROW)),
    );
    if (next !== at) onAt(next);
  };
  const turn = (by: number): void => {
    const next = Math.max(0, Math.min(rows.length - 1, at + by));
    view.current?.scrollTo({ y: next * ROW, animated: false });
    if (next !== at) onAt(next);
  };
  return (
    <ScrollView
      ref={view}
      style={[styles.wheel, wide && styles.wide]}
      contentContainerStyle={styles.rows}
      contentOffset={first}
      automaticallyAdjustsScrollIndicatorInsets={false}
      showsVerticalScrollIndicator={false}
      nestedScrollEnabled
      snapToInterval={ROW}
      decelerationRate="fast"
      onMomentumScrollEnd={stopped}
      // A wheel let go without a flick glides to its row without momentum's end.
      onScrollEndDrag={stopped}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityValue={{ text: rows[at] ?? "" }}
      accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
      onAccessibilityAction={({ nativeEvent }) =>
        turn(nativeEvent.actionName === "increment" ? 1 : -1)
      }
    >
      {rows.map((row, index) => (
        <View key={row} style={styles.row}>
          <Text
            style={[styles.text, index === at && styles.on]}
            numberOfLines={1}
            maxFontSizeMultiplier={1.3}
          >
            {row}
          </Text>
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  wheels: { flexDirection: "row", height: ROW * (2 * AROUND + 1), paddingHorizontal: 8 },
  band: {
    position: "absolute",
    left: 0,
    right: 0,
    top: ROW * AROUND,
    height: ROW,
    borderRadius: 10,
    backgroundColor: colors.surface,
  },
  wheel: { flex: 1 },
  wide: { flex: 2 },
  rows: { paddingVertical: ROW * AROUND },
  row: { height: ROW, alignItems: "center", justifyContent: "center" },
  text: { color: colors.muted, fontSize: 19, fontVariant: ["tabular-nums"] },
  on: { color: colors.text, fontWeight: "600" },
});
