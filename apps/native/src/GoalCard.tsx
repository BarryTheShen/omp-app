/**
 * The chat's goal (omp's goal mode), as the omp app's Progress shows it: the objective, its state, tokens and time, and
 * Pause, Resume and Drop; without one, "Set a goal…" opens a form for the objective and an optional token budget.
 */
import { useState, useSyncExternalStore } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { GOAL_SAID } from "../../ui/src/goal/goalSaid";
import { fmtDuration, fmtTokens } from "../../ui/src/vendor/collab-web/lib/format";
import type { NativeChat } from "./chat";
import { colors } from "./theme";

const say = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);

export function GoalCard({ chat }: { chat: NativeChat }) {
  const goal = useSyncExternalStore(chat.store.subscribe, () => chat.store.getSnapshot().goal);
  const [problem, setProblem] = useState<string | null>(null);
  const [setting, setSetting] = useState(false);
  const run = (op: "pause" | "resume" | "drop") => {
    setProblem(null);
    chat.goal(op).catch((failure: unknown) => setProblem(say(failure)));
  };
  if (goal === null || goal.status === "dropped")
    return setting ? (
      <GoalForm chat={chat} onDone={() => setSetting(false)} />
    ) : (
      <View style={styles.card}>
        <Text style={styles.muted}>No goal in this chat.</Text>
        <Button label="Set a goal…" onPress={() => setSetting(true)} />
      </View>
    );
  return (
    <View style={styles.card} accessibilityLabel="Goal">
      <Text style={styles.objective}>{goal.objective}</Text>
      <Fact name="State" value={GOAL_SAID[goal.status]} />
      <Fact
        name="Tokens"
        value={`${fmtTokens(goal.tokensUsed)}${goal.tokenBudget === undefined ? "" : ` of ${fmtTokens(goal.tokenBudget)}`}`}
      />
      <Fact
        name="Time"
        value={
          goal.timeUsedSeconds < 60
            ? `${Math.max(0, Math.round(goal.timeUsedSeconds))}s`
            : fmtDuration(goal.timeUsedSeconds * 1000)
        }
      />
      {problem === null ? null : <Text style={styles.problem}>{problem}</Text>}
      <View style={styles.buttons}>
        {goal.status === "active" ? <Button label="Pause" onPress={() => run("pause")} /> : null}
        {goal.status === "paused" || goal.status === "budget-limited" ? (
          <Button label="Resume" onPress={() => run("resume")} />
        ) : null}
        <Button label="Drop" danger onPress={() => run("drop")} />
      </View>
    </View>
  );
}

/** Set a goal: the objective, and a token budget if wanted (a whole number of tokens). */
function GoalForm({ chat, onDone }: { chat: NativeChat; onDone: () => void }) {
  const [objective, setObjective] = useState("");
  const [budget, setBudget] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const tokens = budget.trim() === "" ? undefined : Number(budget);
  const budgetWrong = tokens !== undefined && (!Number.isInteger(tokens) || tokens <= 0);
  const submit = () => {
    if (objective.trim() === "" || budgetWrong || saving) return;
    setSaving(true);
    setProblem(null);
    chat
      .goal("create", objective.trim(), tokens)
      .then(onDone, (failure: unknown) => setProblem(say(failure)))
      .finally(() => setSaving(false));
  };
  return (
    <View style={styles.card}>
      <Text style={styles.muted}>omp keeps the goal for this chat and works toward it.</Text>
      <Text style={styles.label}>Objective</Text>
      <TextInput
        style={[styles.input, styles.objectiveInput]}
        value={objective}
        onChangeText={setObjective}
        multiline
        autoFocus
        accessibilityLabel="Objective"
        placeholderTextColor={colors.muted}
      />
      <Text style={styles.label}>Token budget (optional)</Text>
      <TextInput
        style={styles.input}
        value={budget}
        onChangeText={setBudget}
        keyboardType="number-pad"
        accessibilityLabel="Token budget (optional)"
      />
      {budgetWrong ? (
        <Text style={styles.problem}>The budget is a whole number of tokens.</Text>
      ) : problem === null ? null : (
        <Text style={styles.problem}>{problem}</Text>
      )}
      <View style={styles.buttons}>
        <Button label="Cancel" onPress={onDone} />
        <Button label={saving ? "Setting…" : "Set goal"} strong onPress={submit} />
      </View>
    </View>
  );
}

function Fact({ name, value }: { name: string; value: string }) {
  return (
    <View style={styles.fact}>
      <Text style={styles.factName}>{name}</Text>
      <Text style={styles.factValue}>{value}</Text>
    </View>
  );
}

function Button({
  label,
  onPress,
  danger = false,
  strong = false,
}: {
  label: string;
  onPress: () => void;
  danger?: boolean;
  strong?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        strong && styles.strong,
        danger && styles.danger,
        pressed && styles.pressed,
      ]}
    >
      <Text style={[styles.buttonText, danger && styles.dangerText, strong && styles.strongText]}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { gap: 8 },
  objective: { color: colors.text, fontSize: 15 },
  muted: { color: colors.muted, fontSize: 14 },
  fact: { flexDirection: "row", gap: 12 },
  factName: { width: 64, color: colors.muted, fontSize: 14 },
  factValue: { flex: 1, color: colors.text, fontSize: 14, fontVariant: ["tabular-nums"] },
  problem: { color: colors.danger, fontSize: 13 },
  buttons: { flexDirection: "row", gap: 8, flexWrap: "wrap" },
  button: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: colors.surface,
  },
  strong: { backgroundColor: colors.accent },
  strongText: { color: colors.onAccent },
  danger: { backgroundColor: "rgba(229,118,107,0.16)" },
  dangerText: { color: colors.danger },
  pressed: { opacity: 0.7 },
  buttonText: { color: colors.text, fontSize: 14, fontWeight: "500" },
  label: { color: colors.muted, fontSize: 13 },
  input: {
    color: colors.text,
    fontSize: 15,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: colors.surface,
  },
  objectiveInput: { minHeight: 72, textAlignVertical: "top" },
});
