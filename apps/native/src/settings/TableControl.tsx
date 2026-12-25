/**
 * A setting that is a table, as the web app's (`apps/ui/src/settings/TableControl.tsx`): a box a row, with its name, a
 * cross that takes it out, and its value under them; the rows are saved together.
 */
import type { ConfigWriteValue } from "@omp-app/contracts";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import type { Table, TableRow } from "../../../ui/src/settings/tables";
import { type TableDraft, useTable } from "../../../ui/src/settings/useTable";
import { Icon } from "../chrome";
import { Button } from "../dashboard/kit";
import { colors } from "../theme";
import { Picker } from "./app/kit";

export function TableControl({
  label,
  table,
  value,
  disabled,
  write,
}: {
  label: string;
  table: Table;
  value: unknown;
  disabled: boolean;
  write: (value: ConfigWriteValue) => void;
}) {
  const draft = useTable(table, value, (next) => {
    write(next);
    return undefined;
  });
  return (
    <View style={styles.table}>
      {draft.rows.map((row, at) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a row has no name of its own until one is typed
        <View key={at} style={styles.row}>
          <View style={styles.name}>
            <TextInput
              style={[styles.input, styles.grow]}
              value={row.name}
              onChangeText={(name) => draft.set(at, { name })}
              editable={!disabled}
              accessibilityLabel={`${table.name}, row ${at + 1}`}
              placeholder={`${table.name}, e.g. ${table.nameLike}`}
              placeholderTextColor={colors.muted}
              autoCapitalize="none"
              autoCorrect={false}
              spellCheck={false}
              returnKeyType="done"
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Take ${row.name.trim() === "" ? `row ${at + 1}` : row.name} out`}
              disabled={disabled}
              onPress={() => draft.remove(at)}
              hitSlop={10}
              style={({ pressed }) => [styles.out, pressed && styles.dim]}
            >
              <Icon name="xmark" size={13} color={colors.muted} />
            </Pressable>
          </View>
          <Text style={styles.says}>{table.says}</Text>
          <RowValue table={table} row={row} at={at} draft={draft} disabled={disabled} />
        </View>
      ))}
      {draft.wrong === null ? null : <Text style={styles.wrong}>{draft.wrong}</Text>}
      <View style={styles.buttons}>
        <Button
          label="Add…"
          accessibilityLabel={`Add to ${label}`}
          disabled={disabled}
          onPress={draft.add}
        />
        {draft.changed ? (
          <>
            <Button label="Save" primary disabled={disabled} onPress={draft.save} />
            <Button label="Cancel" onPress={draft.cancel} />
          </>
        ) : null}
      </View>
    </View>
  );
}

function RowValue({
  table,
  row,
  at,
  draft,
  disabled,
}: {
  table: Table;
  row: TableRow;
  at: number;
  draft: TableDraft;
  disabled: boolean;
}) {
  const label = `${table.says}, row ${at + 1}`;
  if (table.choices !== undefined)
    return (
      <View style={styles.pick}>
        <Picker
          // Its sheet names the row.
          label={row.name.trim() === "" ? label : `${row.name.trim()}: ${table.says}`}
          choices={table.choices}
          chosen={row.text}
          disabled={disabled}
          onPick={(text) => draft.set(at, { text })}
        />
      </View>
    );
  const lines = table.takes === "lines";
  return (
    <TextInput
      style={[styles.input, lines && styles.lines]}
      value={row.text}
      onChangeText={(text) => draft.set(at, { text })}
      editable={!disabled}
      multiline={lines}
      accessibilityLabel={label}
      placeholder={table.like}
      placeholderTextColor={colors.muted}
      keyboardType={table.takes === "number" ? "number-pad" : "default"}
      autoCapitalize="none"
      autoCorrect={false}
      spellCheck={false}
    />
  );
}

const styles = StyleSheet.create({
  table: { gap: 10, alignSelf: "stretch" },
  row: {
    gap: 6,
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
  },
  name: { flexDirection: "row", alignItems: "center", gap: 10 },
  grow: { flex: 1 },
  out: { padding: 4 },
  says: { color: colors.muted, fontSize: 13 },
  input: {
    color: colors.text,
    fontFamily: "Menlo",
    fontSize: 14,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.background,
  },
  lines: { minHeight: 56, textAlignVertical: "top" },
  pick: { alignSelf: "flex-start" },
  wrong: { color: colors.danger, fontSize: 13 },
  buttons: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  dim: { opacity: 0.5 },
});
