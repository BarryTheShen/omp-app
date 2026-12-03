/**
 * Add an MCP server, or edit one, as the web app's editor (`apps/ui/src/settings/McpServerEditor.tsx`) in a page sheet:
 * its name, where omp keeps it, how omp reaches it (a command with its arguments, variables and folder, or an address
 * with its headers) and its timeout; or JSON as MCP pages publish it, which fills the form. Saved values never reach the
 * phone: a variable or header saved before keeps its value unless one is typed. The form's rules are the web app's
 * (`mcpForm.ts`). Mounted afresh for each opening (the caller's `key`).
 */
import type { McpConfigServer, McpServerConfig } from "@omp-app/contracts";
import { useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import {
  configOf,
  emptyForm,
  formFromJson,
  formOf,
  type McpForm,
  type McpKind,
  type McpPair,
  type McpScope,
} from "../../../ui/src/settings/mcpForm";
import { Button, kit } from "../dashboard/kit";
import { colors } from "../theme";
import { Field, failureWords } from "./app/kit";

export interface McpSave {
  readonly name: string;
  /** The server's name before the edit; null for a new one. */
  readonly previousName: string | null;
  readonly scope: McpScope;
  readonly config: McpServerConfig;
}

const KINDS: readonly { readonly kind: McpKind; readonly label: string }[] = [
  { kind: "stdio", label: "By starting a command" },
  { kind: "http", label: "At an address, over HTTP" },
  { kind: "sse", label: "At an address, over SSE (older servers)" },
];

/** One of a few choices, as a row of pills. */
function Choice<T extends string>({
  label,
  value,
  choices,
  onChange,
}: {
  label: string;
  value: T;
  choices: readonly { readonly value: T; readonly label: string }[];
  onChange: (next: T) => void;
}) {
  return (
    <View style={styles.choices} accessibilityRole="radiogroup" accessibilityLabel={label}>
      {choices.map((choice) => (
        <Pressable
          key={choice.value}
          accessibilityRole="radio"
          accessibilityLabel={choice.label}
          accessibilityState={{ checked: choice.value === value }}
          onPress={() => onChange(choice.value)}
          style={[styles.choice, choice.value === value && styles.choiceOn]}
        >
          <Text style={[styles.choiceText, choice.value === value && styles.choiceTextOn]}>
            {choice.label}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

/** Environment variables or headers: a name and a hidden value a row; a saved value stays unless typed over. */
function Pairs({
  what,
  pairs,
  onChange,
}: {
  what: "Variable" | "Header";
  pairs: readonly McpPair[];
  onChange: (next: readonly McpPair[]) => void;
}) {
  const set = (index: number, change: Partial<McpPair>): void =>
    onChange(pairs.map((pair, at) => (at === index ? { ...pair, ...change } : pair)));
  return (
    <View style={{ gap: 8 }}>
      <Text style={kit.note}>{what === "Variable" ? "Variables" : "Headers"}</Text>
      {pairs.map((pair, index) => {
        const kept = pair.savedKey !== null && pair.key === pair.savedKey;
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: rows have no identity of their own; a name can be typed over
          <View key={index} style={kit.row}>
            <View style={kit.grow}>
              <Field
                label={`${what} ${index + 1} name`}
                placeholder="NAME"
                value={pair.key}
                onChangeText={(key) => set(index, { key })}
              />
            </View>
            <View style={kit.grow}>
              <Field
                label={`${what} ${index + 1} value`}
                secureTextEntry
                placeholder={kept ? "Saved; type to replace" : "Value"}
                value={pair.value}
                onChangeText={(value) => set(index, { value })}
              />
            </View>
            <Button
              label="✕"
              accessibilityLabel={`Remove ${what.toLowerCase()} ${pair.key.trim() === "" ? index + 1 : pair.key.trim()}`}
              onPress={() => onChange(pairs.filter((_, at) => at !== index))}
            />
          </View>
        );
      })}
      <View style={kit.row}>
        <Button
          label={what === "Variable" ? "Add a variable" : "Add a header"}
          onPress={() => onChange([...pairs, { key: "", value: "", savedKey: null }])}
        />
      </View>
    </View>
  );
}

export function McpEditorSheet({
  visible,
  onClose,
  editing,
  hasFolder,
  onSave,
}: {
  visible: boolean;
  onClose: () => void;
  /** The server edited; null to add one. */
  editing: McpConfigServer | null;
  /** A folder is known, so a server can be kept for it alone. */
  hasFolder: boolean;
  /** Writes it; a failure's message is shown here. */
  onSave: (save: McpSave) => Promise<void>;
}) {
  const [form, setForm] = useState<McpForm>(() =>
    editing === null ? emptyForm("user") : formOf(editing),
  );
  const [view, setView] = useState<"form" | "json">("form");
  const [json, setJson] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const change = (next: Partial<McpForm>): void => setForm((shown) => ({ ...shown, ...next }));
  const fill = (): void => {
    const read = formFromJson(json, form.scope);
    if ("problem" in read) {
      setProblem(read.problem);
      return;
    }
    setForm({
      ...read.form,
      name: read.form.name === "" ? form.name : read.form.name,
      enabled: read.form.enabled ?? form.enabled,
    });
    setNote(read.note);
    setProblem(null);
    setView("form");
  };
  const save = async (): Promise<void> => {
    const made = configOf(form);
    if ("problem" in made) {
      setProblem(made.problem);
      return;
    }
    setSaving(true);
    setProblem(null);
    try {
      await onSave({
        name: made.name,
        previousName: editing?.name ?? null,
        scope: editing?.scope ?? form.scope,
        config: made.config,
      });
      onClose();
    } catch (failure) {
      setProblem(failureWords(failure));
    } finally {
      setSaving(false);
    }
  };
  const kept = editing?.scope ?? form.scope;
  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <View style={styles.sheet}>
        <View style={styles.head}>
          <Pressable accessibilityRole="button" onPress={onClose} hitSlop={10}>
            <Text style={styles.cancel}>Cancel</Text>
          </Pressable>
          <Text style={styles.heading} numberOfLines={1}>
            {editing === null ? "Add an MCP server" : `Edit ${editing.name}`}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={editing === null ? "Add the server" : "Save the server"}
            disabled={saving}
            onPress={() => void save()}
            hitSlop={10}
          >
            <Text style={[styles.done, saving && styles.off]}>
              {saving ? "Saving…" : editing === null ? "Add" : "Save"}
            </Text>
          </Pressable>
        </View>
        <ScrollView
          automaticallyAdjustsScrollIndicatorInsets={false}
          contentContainerStyle={styles.body}
          keyboardShouldPersistTaps="handled"
          automaticallyAdjustKeyboardInsets
        >
          <Text style={kit.muted}>
            {kept === "user"
              ? "Kept in your MCP file: every chat in every folder can use it."
              : "Kept in this folder's MCP file: only chats in this folder use it."}
          </Text>
          <Choice
            label="Fill it in"
            value={view}
            choices={[
              { value: "form", label: "Form" },
              { value: "json", label: "JSON" },
            ]}
            onChange={setView}
          />
          {view === "json" ? (
            <>
              <Field
                label={`The server's JSON, as MCP pages publish it: {"mcpServers": {"name": {…}}}, VS Code's {"servers": …}, or one server's own object.`}
                multiline
                value={json}
                placeholder={
                  '{\n  "mcpServers": {\n    "github": {\n      "command": "npx",\n      "args": ["-y", "@modelcontextprotocol/server-github"]\n    }\n  }\n}'
                }
                onChangeText={setJson}
                style={styles.area}
              />
              <View style={kit.row}>
                <Button label="Fill the form" disabled={json.trim() === ""} onPress={fill} />
              </View>
            </>
          ) : (
            <>
              <Field
                label="Name (letters, digits, '.', ':', '-', '_' and single spaces)"
                testID="mcp-name"
                value={form.name}
                onChangeText={(name) => change({ name })}
              />
              {editing === null && hasFolder ? (
                <Choice
                  label="Kept for"
                  value={form.scope}
                  choices={[
                    { value: "user", label: "Every folder" },
                    { value: "project", label: "This folder only" },
                  ]}
                  onChange={(scope) => change({ scope })}
                />
              ) : null}
              <Choice
                label="omp reaches it"
                value={form.kind}
                choices={KINDS.map((one) => ({ value: one.kind, label: one.label }))}
                onChange={(kind) => change({ kind })}
              />
              {form.kind === "stdio" ? (
                <>
                  <Field
                    label="Command"
                    testID="mcp-command"
                    placeholder="npx"
                    value={form.command}
                    onChangeText={(command) => change({ command })}
                  />
                  <Field
                    label="Arguments, one a line, as the server's page lists them"
                    multiline
                    placeholder={"-y\n@modelcontextprotocol/server-github"}
                    value={form.args}
                    onChangeText={(args) => change({ args })}
                    style={styles.area}
                  />
                  <Pairs what="Variable" pairs={form.env} onChange={(env) => change({ env })} />
                  <Field
                    label="Folder it runs in (empty: the chat's folder)"
                    value={form.cwd}
                    onChangeText={(cwd) => change({ cwd })}
                  />
                </>
              ) : (
                <>
                  <Field
                    label="Address"
                    keyboardType="url"
                    placeholder="https://mcp.example.com/mcp"
                    value={form.url}
                    onChangeText={(url) => change({ url })}
                  />
                  <Pairs
                    what="Header"
                    pairs={form.headers}
                    onChange={(headers) => change({ headers })}
                  />
                </>
              )}
              <Field
                label="Timeout in seconds (empty: omp's own)"
                keyboardType="decimal-pad"
                value={form.timeout}
                onChangeText={(timeout) => change({ timeout })}
              />
            </>
          )}
          {note === null ? null : <Text style={kit.muted}>{note}</Text>}
          {problem === null ? null : <Text style={kit.problem}>{problem}</Text>}
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  sheet: { flex: 1, backgroundColor: colors.background },
  head: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    padding: 16,
  },
  heading: { flex: 1, textAlign: "center", color: colors.text, fontSize: 17, fontWeight: "600" },
  cancel: { color: colors.muted, fontSize: 17 },
  done: { color: colors.accent, fontSize: 17, fontWeight: "600" },
  off: { opacity: 0.4 },
  body: { gap: 14, paddingHorizontal: 16, paddingBottom: 48 },
  area: { minHeight: 120, textAlignVertical: "top", fontFamily: "Menlo", fontSize: 13 },
  choices: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  choice: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 16,
    backgroundColor: colors.surface,
  },
  choiceOn: { backgroundColor: colors.border },
  choiceText: { color: colors.muted, fontSize: 14 },
  choiceTextOn: { color: colors.text, fontWeight: "600" },
});
