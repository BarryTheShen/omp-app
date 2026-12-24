/**
 * The control for one of omp's settings, by omp's type for it, as the web app's (`apps/ui/src/settings/
 * SettingControl.tsx`): a switch; a choice (a few short ones as a segmented switch, as the web shows them, more in a
 * sheet); a text or a number, saved when the field is left (empty takes it out of the file); a list of lines; a list
 * picked from omp's entries (in order when the order matters); a table; JSON for a value none of them can show; and a
 * secret, set or replaced without ever being shown.
 */

import type { ConfigEntry, ConfigWriteValue, JsonValue } from "@omp-app/contracts";
import { useEffect, useState } from "react";
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import type { SettingDef } from "../../../ui/src/settings/data";
import {
  allText,
  choiceNow,
  choicesOf,
  choiceValue,
  onOff,
  roomy,
  segmented,
} from "../../../ui/src/settings/model";
import { rowsOf, tableOf } from "../../../ui/src/settings/tables";
import { AppSwitch } from "../AppSwitch";
import { showSheet } from "../actionSheet";
import { colors } from "../theme";
import { Picker } from "./app/kit";
import { TableControl } from "./TableControl";

type Write = (value: ConfigWriteValue | "unset") => void;

interface Props {
  def: SettingDef;
  value: unknown;
  disabled: boolean;
  write: Write;
}

export function SettingControl({
  def,
  entry,
  value,
  disabled,
  write,
}: Props & { entry: ConfigEntry | undefined }) {
  if (def.secret) {
    const isSet = entry?.secret === true && entry.isSet;
    return (
      <View style={styles.row}>
        <Text style={styles.muted}>{isSet ? "Set" : "Not set"}</Text>
        <Pill
          label={isSet ? "Replace" : "Set"}
          accessibilityLabel={`${isSet ? "Replace" : "Set"} ${def.label}`}
          disabled={disabled}
          onPress={() =>
            Alert.prompt(
              def.label,
              "It is kept in omp's settings and never shown again.",
              (typed) => {
                if ((typed ?? "") !== "")
                  write({ secret: true, action: "set", value: typed ?? "" });
              },
              "secure-text",
            )
          }
        />
      </View>
    );
  }
  const props = { def, value, disabled, write };
  const table = tableOf(def.key);
  if (table !== undefined && rowsOf(table, value) !== null)
    return (
      <TableControl
        label={def.label}
        table={table}
        value={value}
        disabled={disabled}
        write={write}
      />
    );
  switch (def.type) {
    case "boolean":
      return (
        <AppSwitch
          accessibilityLabel={def.label}
          testID={`setting-${def.key}`}
          value={value === true}
          disabled={disabled}
          onValueChange={(checked) => write({ secret: false, value: checked })}
        />
      );
    case "enum":
      return onOff(def) ? (
        <AppSwitch
          accessibilityLabel={def.label}
          testID={`setting-${def.key}`}
          value={value === "on"}
          disabled={disabled}
          onValueChange={(on) => write({ secret: false, value: on ? "on" : "off" })}
        />
      ) : (
        <ChoiceControl {...props} />
      );
    case "number":
    case "string":
      return choicesOf(def).length > 0 ? (
        <ChoiceControl {...props} />
      ) : (
        <TextControl {...props} numeric={def.type === "number"} />
      );
    case "array":
      if (choicesOf(def).length > 0) return <MemberControl {...props} />;
      return allText(value) ? <LinesControl {...props} /> : <JsonControl {...props} />;
    default:
      return <JsonControl {...props} />;
  }
}

function Pill({
  label,
  onPress,
  disabled = false,
  accessibilityLabel,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  accessibilityLabel?: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={6}
      style={({ pressed }) => [styles.pill, (pressed || disabled) && styles.dim]}
    >
      <Text style={styles.pillText}>{label}</Text>
    </Pressable>
  );
}

/** One of omp's choices: a few short ones side by side, as the web's segmented switch; more, picked from a sheet. */
function ChoiceControl({ def, value, disabled, write }: Props) {
  const choices = choicesOf(def);
  const current = choices.find((choice) => choice.value === choiceNow(def, value));
  const pick = (chosen: string) => write({ secret: false, value: choiceValue(def, chosen) });
  if (!segmented(choices))
    return (
      <Picker
        label={def.label}
        choices={choices}
        chosen={current?.value}
        {...(current !== undefined || value === undefined || value === null
          ? {}
          : { face: String(value) })}
        disabled={disabled}
        onPick={pick}
      />
    );
  // Long ones stand under the words, sharing the row's width.
  const wide = roomy(def);
  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={def.label}
      style={[styles.segments, wide && styles.segmentsWide]}
    >
      {choices.map((choice) => {
        const on = choice === current;
        return (
          <Pressable
            key={choice.value}
            accessibilityRole="radio"
            accessibilityLabel={choice.label}
            accessibilityState={{ selected: on, disabled }}
            disabled={disabled}
            onPress={() => {
              if (!on) pick(choice.value);
            }}
            hitSlop={4}
            style={[
              styles.segment,
              wide && styles.segmentWide,
              on && styles.segmentOn,
              disabled && styles.dim,
            ]}
          >
            <Text style={[styles.segmentText, on && styles.segmentTextOn]}>{choice.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** A text or a number, saved when the field is left; empty takes it out of the file. */
function TextControl({ def, value, disabled, write, numeric }: Props & { numeric: boolean }) {
  const shown = value === undefined || value === null ? "" : String(value);
  const [draft, setDraft] = useState(shown);
  const [wrong, setWrong] = useState<string | null>(null);
  useEffect(() => setDraft(shown), [shown]);
  const commit = () => {
    if (draft === shown) return;
    if (draft.trim() === "") {
      write("unset");
      return;
    }
    if (numeric) {
      const number = Number(draft.trim());
      if (!Number.isFinite(number)) {
        setWrong("Type a number.");
        return;
      }
      setWrong(null);
      write({ secret: false, value: number });
      return;
    }
    write({ secret: false, value: draft });
  };
  return (
    <View style={numeric ? styles.numeric : styles.field}>
      <TextInput
        style={[styles.input, numeric && styles.number]}
        value={draft}
        onChangeText={(text) => {
          setDraft(text);
          setWrong(null);
        }}
        onEndEditing={commit}
        onSubmitEditing={commit}
        editable={!disabled}
        accessibilityLabel={def.label}
        placeholder={def.default === undefined ? "Not set" : String(def.default)}
        placeholderTextColor={colors.muted}
        keyboardType={numeric ? "numbers-and-punctuation" : "default"}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="done"
      />
      {wrong === null ? null : <Text style={styles.problem}>{wrong}</Text>}
    </View>
  );
}

const linesOf = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : []);

/** A list, a line an entry; blank lines left out. */
function LinesControl({ def, value, disabled, write }: Props) {
  const shown = linesOf(value).join("\n");
  const [draft, setDraft] = useState(shown);
  useEffect(() => setDraft(shown), [shown]);
  const commit = () => {
    const lines = draft
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line !== "");
    if (lines.join("\n") === shown) return;
    write({ secret: false, value: lines });
  };
  return (
    <TextInput
      style={[styles.input, styles.multi]}
      value={draft}
      onChangeText={setDraft}
      onEndEditing={commit}
      editable={!disabled}
      multiline
      accessibilityLabel={def.label}
      placeholder="One a line"
      placeholderTextColor={colors.muted}
      autoCapitalize="none"
      autoCorrect={false}
    />
  );
}

/** A list picked from omp's entries: those in it (in order when the order matters), and Add for the rest. */
function MemberControl({ def, value, disabled, write }: Props) {
  const choices = choicesOf(def);
  const picked = linesOf(value);
  const labelOf = (member: string) =>
    choices.find((choice) => choice.value === member)?.label ?? member;
  const rest = choices.filter((choice) => !picked.includes(choice.value));
  const save = (next: string[]) => write({ secret: false, value: next });
  const moved = (index: number, by: -1 | 1) => {
    const next = [...picked];
    const [taken] = next.splice(index, 1);
    if (taken === undefined) return;
    next.splice(index + by, 0, taken);
    save(next);
  };
  return (
    <View style={styles.members}>
      {picked.length === 0 ? <Text style={styles.muted}>None</Text> : null}
      {picked.map((member, index) => (
        <View key={member} style={styles.row}>
          <Text style={[styles.text, styles.grow]}>{labelOf(member)}</Text>
          {def.ordered === true ? (
            <>
              <Pill
                label="↑"
                accessibilityLabel={`Move ${labelOf(member)} up`}
                disabled={disabled || index === 0}
                onPress={() => moved(index, -1)}
              />
              <Pill
                label="↓"
                accessibilityLabel={`Move ${labelOf(member)} down`}
                disabled={disabled || index === picked.length - 1}
                onPress={() => moved(index, 1)}
              />
            </>
          ) : null}
          <Pill
            label="✕"
            accessibilityLabel={`Take ${labelOf(member)} out`}
            disabled={disabled}
            onPress={() => save(picked.filter((each) => each !== member))}
          />
        </View>
      ))}
      {rest.length === 0 ? null : (
        <View style={styles.row}>
          <Pill
            label="Add…"
            accessibilityLabel={`Add to ${def.label}`}
            disabled={disabled}
            onPress={() =>
              showSheet(
                {
                  title: def.label,
                  options: [...rest.map((choice) => choice.label), "Cancel"],
                  cancelButtonIndex: rest.length,
                },
                (index) => {
                  const chosen = rest[index];
                  if (chosen !== undefined) save([...picked, chosen.value]);
                },
              )
            }
          />
        </View>
      )}
    </View>
  );
}

/** JSON: a list or an object as omp's type says; Save when it parses. */
function JsonControl({ def, value, disabled, write }: Props) {
  const list = def.type === "array";
  const shown = value === undefined || value === null ? "" : JSON.stringify(value, null, 2);
  const [draft, setDraft] = useState(shown);
  const [wrong, setWrong] = useState<string | null>(null);
  useEffect(() => setDraft(shown), [shown]);
  const save = () => {
    if (draft.trim() === "") {
      write("unset");
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(draft);
    } catch {
      setWrong("This is not valid JSON.");
      return;
    }
    if (list !== Array.isArray(parsed) || parsed === null || typeof parsed !== "object") {
      setWrong(list ? "This takes a JSON list: [ … ]." : "This takes a JSON object: { … }.");
      return;
    }
    setWrong(null);
    write({ secret: false, value: parsed as JsonValue });
  };
  return (
    <View style={styles.field}>
      <TextInput
        style={[styles.input, styles.multi, styles.code]}
        value={draft}
        onChangeText={(text) => {
          setDraft(text);
          setWrong(null);
        }}
        editable={!disabled}
        multiline
        accessibilityLabel={def.label}
        placeholder={list ? "[]" : "{}"}
        placeholderTextColor={colors.muted}
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
      />
      {wrong === null ? null : <Text style={styles.problem}>{wrong}</Text>}
      {draft === shown ? null : (
        <View style={styles.row}>
          <Pill label="Save" disabled={disabled} onPress={save} />
          <Pill label="Cancel" onPress={() => setDraft(shown)} />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  grow: { flex: 1 },
  text: { color: colors.text, fontSize: 15 },
  muted: { color: colors.muted, fontSize: 14 },
  problem: { color: colors.danger, fontSize: 12 },
  pill: {
    paddingHorizontal: 12,
    minHeight: 32,
    justifyContent: "center",
    borderRadius: 8,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
  },
  pillText: { color: colors.text, fontSize: 14 },
  dim: { opacity: 0.5 },
  segments: {
    flexDirection: "row",
    padding: 2,
    gap: 2,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: colors.border,
  },
  segmentsWide: { alignSelf: "stretch" },
  segment: {
    minHeight: 30,
    paddingHorizontal: 10,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 7,
  },
  segmentWide: { flex: 1 },
  segmentOn: { backgroundColor: colors.surface },
  segmentText: { color: colors.muted, fontSize: 13 },
  segmentTextOn: { color: colors.text },
  field: { gap: 4, alignSelf: "stretch" },
  numeric: { gap: 4, alignItems: "flex-end" },
  input: {
    color: colors.text,
    fontSize: 15,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.background,
  },
  number: { minWidth: 80, textAlign: "right" },
  multi: { minHeight: 80, textAlignVertical: "top" },
  code: { fontFamily: "Menlo", fontSize: 13 },
  members: { gap: 6, alignSelf: "stretch" },
});
