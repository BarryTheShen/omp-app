/**
 * One of omp's settings, as the web app's row (`apps/ui/src/settings/SettingsPage.tsx`, `SettingRow`): its label (a dot
 * when it is changed from omp's default in this scope's file), omp's description (among a search's finds with "Terminal
 * only." first for one only omp's terminal reads), omp's risk note, the variable that sets it while that variable is set (then it cannot be
 * changed here), its control, and Reset.
 */
import { asSentence, type ConfigWriteValue } from "@omp-app/contracts";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useLate } from "../../../ui/src/late";
import type { SettingDef } from "../../../ui/src/settings/data";
import {
  changedHere,
  codeParts,
  inForce,
  roomy,
  valueText,
  wide,
} from "../../../ui/src/settings/model";
import { colors } from "../theme";
import { SettingControl } from "./SettingControl";
import type { Settings } from "./useSettings";

/** Says that a change is still on its way, once it takes long: the control shows it from the press on. */
function SavingLate() {
  return useLate() ? <Text style={styles.saving}>Saving…</Text> : null;
}

export function SettingRow({
  def,
  settings,
  searched = false,
}: {
  def: SettingDef;
  settings: Settings;
  /** Among a search's finds, where one only omp's terminal reads says so; on its page the fold it is in does. */
  searched?: boolean;
}) {
  const [problem, setProblem] = useState<string | null>(null);
  /** The changes of it on their way. */
  const [saving, setSaving] = useState(0);
  const [resets, setResets] = useState(0);
  const { config, layer } = settings;
  const entry = config.entries.get(def.key);
  const changed = changedHere(entry, layer);
  const variable = entry?.source === "env" ? (entry.overriddenBy ?? "a variable") : null;
  const write = async (value: ConfigWriteValue | "unset"): Promise<boolean> => {
    setProblem(null);
    setSaving((count) => count + 1);
    try {
      await config.write(def.key, value);
      return true;
    } catch (failure) {
      setProblem(
        `Could not save the setting. ${asSentence(failure instanceof Error ? failure.message : String(failure))}`,
      );
      return false;
    } finally {
      setSaving((count) => count - 1);
    }
  };
  const control = (
    <SettingControl
      // Reset takes what is typed in the field along.
      key={resets}
      def={def}
      entry={entry}
      value={inForce(def, config.entries)}
      disabled={variable !== null || !config.loaded}
      write={write}
    />
  );
  // The words run under the label and its control, over the whole width; what needs more room than a switch or a short
  // choice (a text, a list, long choices) goes under them.
  const below = wide(def) || roomy(def);
  return (
    <View style={styles.row}>
      <View style={styles.top}>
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
        {below ? null : control}
      </View>
      <Text style={styles.description}>
        {searched && def.terminalOnly === true ? (
          <Text style={styles.terminal}>Terminal only. </Text>
        ) : null}
        {codeParts(def.description).map(({ text, code }, at) =>
          code ? (
            // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one text, always in their order
            <Text key={at} style={styles.code}>
              {text}
            </Text>
          ) : (
            text
          ),
        )}
      </Text>
      {def.warning === undefined ? null : <Text style={styles.warning}>⚠ {def.warning}</Text>}
      {variable === null ? null : (
        <Text style={styles.note}>
          ${variable} controls this setting while the variable is set.
        </Text>
      )}
      {problem === null ? null : <Text style={styles.problem}>{problem}</Text>}
      {below ? <View style={styles.below}>{control}</View> : null}
      {changed && variable === null ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Reset ${def.label}`}
          onPress={() => {
            setResets((count) => count + 1);
            void write("unset");
          }}
          hitSlop={8}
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
    gap: 4,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  // A control that would leave the label less than half the row (at a large type) goes under it.
  top: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 12, rowGap: 6 },
  labelLine: { flex: 1, minWidth: "45%", flexDirection: "row", alignItems: "center", gap: 6 },
  label: { color: colors.text, fontSize: 16, flexShrink: 1 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.accent },
  description: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  terminal: { color: colors.text },
  code: { color: colors.text, fontFamily: "Menlo", fontSize: 12 },
  below: { marginTop: 4 },
  warning: { color: colors.warning, fontSize: 13 },
  note: { color: colors.text, fontSize: 13 },
  saving: { color: colors.muted, fontSize: 13 },
  problem: { color: colors.danger, fontSize: 13 },
  reset: { alignSelf: "flex-start", marginTop: 4 },
  resetText: { color: colors.accent, fontSize: 14, fontWeight: "600" },
});
