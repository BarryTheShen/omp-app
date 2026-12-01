/**
 * A request that failed, as one strip (the web app's `FailureRow`): what omp said, once (a long one in four lines, all
 * of it on a tap), and what to do about it. Retry and Switch model are offered on the chat's last word only. When the
 * app continues the chat by itself after a usage limit, the strip says when, Retry becomes Continue now, and Don't
 * continue leaves the chat stopped.
 */
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { createContext, useContext, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { continueTime } from "../../ui/src/chat/continueTime";
import { Icon, type IconName } from "./chrome";
import { colors } from "./theme";

/** What the strip's buttons do: the chat screen's. */
export interface FailureActions {
  /** When the app continues the chat by itself (epoch ms); null when it will not. */
  readonly continuesAt: number | null;
  readonly retry: () => Promise<void>;
  readonly dontContinue: () => Promise<void>;
  readonly switchModel: () => void;
}

export const FailureContext = createContext<FailureActions | null>(null);

const LONG = 280;
const say = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);

export function FailureStrip({ error, latest }: { error: string; latest: boolean }) {
  const actions = useContext(FailureContext);
  const [whole, setWhole] = useState(false);
  const [copied, setCopied] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const long = error.length > LONG;
  const continuesAt = actions?.continuesAt ?? null;
  const continuing = latest && continuesAt !== null;
  const run = (what: string, action: () => Promise<void>) => {
    setProblem(null);
    action().catch((failure: unknown) => setProblem(`${what}: ${say(failure)}`));
  };
  return (
    <View style={styles.strip} accessibilityRole="alert">
      <Text style={styles.head}>The request failed</Text>
      <Text style={styles.error} numberOfLines={long && !whole ? 4 : undefined} selectable>
        {error}
      </Text>
      {long ? (
        <Pressable accessibilityRole="button" onPress={() => setWhole(!whole)} hitSlop={8}>
          <Text style={styles.link}>{whole ? "Show less" : "Show all of it"}</Text>
        </Pressable>
      ) : null}
      {continuing ? (
        <View style={styles.continues}>
          <Icon name="clock" size={13} color={colors.muted} />
          <Text style={styles.note}>
            Continues by itself at {continueTime(continuesAt)}, after the usage limit resets.
          </Text>
        </View>
      ) : null}
      <View style={styles.buttons}>
        {latest && actions !== null ? (
          <Button
            icon="arrow.counterclockwise"
            label={continuing ? "Continue now" : "Retry"}
            strong
            onPress={() => run("Could not retry", actions.retry)}
          />
        ) : null}
        {continuing && actions !== null ? (
          <Button
            label="Don't continue"
            onPress={() => run("It will still continue", actions.dontContinue)}
          />
        ) : null}
        <Button
          icon="doc.on.doc"
          label={copied ? "Copied" : "Copy error"}
          onPress={() => {
            void Clipboard.setStringAsync(error).then(() => {
              setCopied(true);
              void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            });
          }}
        />
        {latest && actions !== null ? (
          <Button icon="arrow.triangle.swap" label="Switch model" onPress={actions.switchModel} />
        ) : null}
      </View>
      {problem === null ? null : <Text style={styles.problem}>{problem}</Text>}
    </View>
  );
}

function Button({
  icon,
  label,
  strong = false,
  onPress,
}: {
  icon?: IconName;
  label: string;
  strong?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.button, strong && styles.strong, pressed && styles.pressed]}
    >
      {icon === undefined ? null : <Icon name={icon} size={13} color={colors.text} />}
      <Text style={styles.buttonText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  strip: {
    gap: 8,
    padding: 12,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(229,118,107,0.45)",
    backgroundColor: "rgba(229,118,107,0.07)",
  },
  head: { color: colors.danger, fontSize: 13, fontWeight: "600" },
  error: { color: colors.text, fontSize: 15, lineHeight: 21 },
  link: { color: colors.accent, fontSize: 14 },
  continues: { flexDirection: "row", alignItems: "center", gap: 6 },
  note: { color: colors.muted, fontSize: 13, flex: 1 },
  buttons: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  button: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: 18,
    backgroundColor: colors.surface,
  },
  strong: { backgroundColor: colors.border },
  pressed: { opacity: 0.7 },
  buttonText: { color: colors.text, fontSize: 14, fontWeight: "500" },
  problem: { color: colors.danger, fontSize: 13 },
});
