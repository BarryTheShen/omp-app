/** The days and the time of a wake, in its form. */
import { StyleSheet, Text, View } from "react-native";
import { clockWords, WEEK, zoneHere } from "../../../ui/src/standing/words";
import { kit } from "../dashboard/kit";
import { Pick, TimeOfDay } from "./TimeOfDay";

const DAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

export function WakeTime({
  days,
  at,
  zone,
  onType,
}: {
  days: readonly number[];
  /** "09:00". */
  at: string;
  zone: string;
  onType: (part: { days: readonly number[] } | { at: string }) => void;
}) {
  return (
    <>
      <View style={styles.days} accessibilityLabel="Days">
        {WEEK.map(({ day, name }) => {
          const on = days.includes(day);
          return (
            <Pick
              key={day}
              label={name}
              says={DAY_NAMES[day] ?? name}
              role="checkbox"
              chosen={on}
              style={styles.day}
              onPress={() =>
                onType({ days: on ? days.filter((each) => each !== day) : [...days, day] })
              }
            />
          );
        })}
      </View>
      <Text style={[kit.text, styles.clock]}>
        {clockWords(at)}
        {zone === zoneHere() ? "" : `, ${zone}`}
      </Text>
      <TimeOfDay at={at} onChange={(next) => onType({ at: next })} />
    </>
  );
}

const styles = StyleSheet.create({
  days: { flexDirection: "row" },
  day: { flex: 1 },
  clock: { textAlign: "center", fontSize: 20, fontVariant: ["tabular-nums"] },
});
