/** A time of day, each hour and the quarters a tap away: iOS's own wheel is a native module the app does not have. */
import { Pressable, StyleSheet, Text, View, type ViewStyle } from "react-native";
import { minutesToChoose } from "../../../ui/src/chat/taskTime";
import { clockWords } from "../../../ui/src/standing/words";
import { colors } from "../theme";

const two = (value: number): string => String(value).padStart(2, "0");
const HOURS = Array.from({ length: 12 }, (_, hour) => hour);

export function TimeOfDay({ at, onChange }: { at: string; onChange: (at: string) => void }) {
  const [hour = 9, minute = 0] = at.split(":").map(Number);
  return (
    <View style={styles.time}>
      {[
        { half: "AM", from: 0 },
        { half: "PM", from: 12 },
      ].map(({ half, from }) => (
        <View key={half} style={styles.half}>
          <Text style={styles.name} maxFontSizeMultiplier={1.2}>
            {half}
          </Text>
          <View style={styles.hours}>
            {HOURS.map((each) => (
              <Pick
                key={each}
                label={String(each === 0 ? 12 : each)}
                says={clockWords(`${two(from + each)}:00`)}
                chosen={hour === from + each}
                style={styles.hour}
                onPress={() => onChange(`${two(from + each)}:${two(minute)}`)}
              />
            ))}
          </View>
        </View>
      ))}
      <View style={styles.minutes}>
        {minutesToChoose(minute).map((each) => (
          <Pick
            key={each}
            label={`:${two(each)}`}
            says={`${each} minutes`}
            chosen={minute === each}
            style={styles.minute}
            onPress={() => onChange(`${two(hour)}:${two(each)}`)}
          />
        ))}
      </View>
    </View>
  );
}

/** One of several, side by side; the chosen one stands out. */
export function Pick({
  label,
  says,
  chosen,
  role = "radio",
  style,
  onPress,
}: {
  label: string;
  /** What VoiceOver says. */
  says: string;
  chosen: boolean;
  /** `checkbox` where several may be chosen. */
  role?: "radio" | "checkbox";
  /** How wide it is in its row. */
  style: ViewStyle;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityLabel={says}
      accessibilityState={{ checked: chosen }}
      onPress={onPress}
      style={[styles.cell, style]}
    >
      <View style={[styles.face, chosen && styles.on]}>
        <Text style={[styles.label, chosen && styles.onLabel]} maxFontSizeMultiplier={1.2}>
          {label}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  time: { gap: 12 },
  half: { flexDirection: "row", alignItems: "center", gap: 6 },
  name: { width: 28, color: colors.muted, fontSize: 13, fontWeight: "600" },
  hours: { flex: 1, flexDirection: "row", flexWrap: "wrap" },
  hour: { width: "16.66%" },
  minutes: { flexDirection: "row", paddingLeft: 34 },
  minute: { flex: 1 },
  cell: { minHeight: 44, padding: 2 },
  face: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 10,
    backgroundColor: colors.surface,
  },
  on: { backgroundColor: colors.accent },
  label: { color: colors.text, fontSize: 15, fontVariant: ["tabular-nums"] },
  onLabel: { color: colors.onAccent, fontWeight: "600" },
});
