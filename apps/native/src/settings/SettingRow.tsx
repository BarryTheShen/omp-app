/**
 * One of omp's settings, as the web app's row (`apps/ui/src/settings/SettingsPage.tsx`, `SettingRow`): its label (a dot
 * when it is changed from omp's default in this scope's file), omp's description ("Terminal only." first for one only
 * omp's terminal reads), omp's risk note, the variable that sets it while that variable is set (then it cannot be
 * changed here), its control, and Reset.
 */
import type { ConfigWriteValue } from "@omp-app/contracts";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useLate } from "../../../ui/src/late";
import type { SettingDef } from "../../../ui/src/settings/data";
import { changedHere, inForce, valueText, wide } from "../../../ui/src/settings/model";
import { colors } from "../theme";
import { SettingControl } from "./SettingControl";
import type { Settings } from "./useSettings";

/** Says that a change is still on its way, once it takes long: the control shows it from the press on. */
function SavingLate() {
  return useLate() ? <Text style={styles.saving}>Saving…</Text> : null;
}

export function SettingRow({ def, settings }: { def: SettingDef; settings: Settings }) {
  const [problem, setProblem] = useState<string | null>(null);
  /** The changes of it on their way. */
  const [saving, setSaving] = useState(0);
  const { config, layer } = settings;
  const entry = config.entries.get(def.key);
  const changed = changedHere(entry, layer);
  const variable = entry?.source === "env" ? (entry.overriddenBy ?? "a variable") : null;
  const write = (value: ConfigWriteValue | "unset"): void => {
    setProblem(null);
    setSaving((count) => count + 1);
    config
      .write(def.key, value)
      .catch((failure: unknown) =>
        setProblem(
          `Could not save it: ${failure instanceof Error ? failure.message : String(failure)}`,
        ),
      )
      .finally(() => setSaving((count) => count - 1));
  };
  const control = (
    <SettingControl
      def={def}
      entry={entry}
      value={inForce(def, config.entries)}
      disabled={variable !== null || !config.loaded}
      write={write}
    />
  );
  return (
    <View style={styles.row}>
      <View style={styles.top}>
        <View style={styles.words}>
          <View style={styles.labelLine}>
            <Text style={styles.label}>{def.label}</Text>
            {changed ? (
              <View
                style={styles.dot}
                accessibilityRole="image"
                accessibilityLabel={`Changed from default: ${valueText(def, def.default)}`}
              />
            ) : null}
            {saving > 0 ? <SavingLate /> : null}
          </View>
          <Text style={styles.description}>
            {def.terminalOnly === true ? (
              <Text style={styles.terminal}>Terminal only. </Text>
            ) : null}
            {def.description}
          </Text>
          {def.warning === undefined ? null : <Text style={styles.warning}>⚠ {def.warning}</Text>}
          {variable === null ? null : (
            <Text style={styles.note}>${variable} sets it while that variable is set.</Text>
          )}
          {problem === null ? null : <Text style={styles.problem}>{problem}</Text>}
        </View>
        {wide(def) ? null : control}
      </View>
      {wide(def) ? control : null}
      {changed && variable === null ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Reset ${def.label}`}
          onPress={() => write("unset")}
          hitSlop={6}
          style={styles.reset}
        >
          <Text style={styles.resetText}>Reset</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  top: { flexDirection: "row", alignItems: "flex-start", gap: 12 },
  words: { flex: 1, gap: 3 },
  labelLine: { flexDirection: "row", alignItems: "center", gap: 6 },
  label: { color: colors.text, fontSize: 16 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.accent },
  description: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  terminal: { color: colors.text },
  warning: { color: colors.warning, fontSize: 13 },
  note: { color: colors.text, fontSize: 13 },
  saving: { color: colors.muted, fontSize: 13 },
  problem: { color: colors.danger, fontSize: 13 },
  reset: { alignSelf: "flex-start" },
  resetText: { color: colors.accent, fontSize: 14, fontWeight: "600" },
});
