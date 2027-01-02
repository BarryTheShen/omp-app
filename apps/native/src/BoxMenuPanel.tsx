/**
 * The `/` and `@` menu above the message box: omp's commands (name and what it does) or the other chats and the chat
 * folder's files and folders. A tap takes a row; ✕ closes the menu until the caret leaves the trigger. Taps work with
 * the keyboard up.
 */
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { chatKind } from "../../ui/src/chat/chatsToMention";
import type { MenuRow, Trigger } from "./boxMenu";
import { Glass, Icon } from "./chrome";
import { colors } from "./theme";

export function BoxMenuPanel({
  trigger,
  rows,
  loading,
  onChoose,
  onDismiss,
}: {
  trigger: Trigger;
  rows: readonly MenuRow[];
  loading: boolean;
  onChoose: (row: MenuRow) => void;
  onDismiss: () => void;
}) {
  const commands = trigger.kind === "command";
  const more = rows.some((row) => row.kind === "extension");
  const chats = rows.some((row) => row.kind === "chat");
  return (
    <Glass style={styles.panel}>
      <View style={styles.head}>
        <Text style={styles.title}>
          {commands
            ? "Commands"
            : chats
              ? more
                ? "Chats, files and more"
                : "Chats and files"
              : more
                ? "Files and more"
                : "Files"}
        </Text>
        {loading ? <ActivityIndicator size="small" color={colors.muted} /> : null}
        <View style={styles.spacer} />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={commands ? "Close the command list" : "Close the list"}
          onPress={onDismiss}
          hitSlop={10}
        >
          <Icon name="xmark" size={12} color={colors.muted} />
        </Pressable>
      </View>
      {rows.length === 0 && !loading ? (
        <Text style={styles.empty}>
          {commands
            ? "No matching commands."
            : trigger.query === ""
              ? "Enter part of a name."
              : "No results."}
        </Text>
      ) : (
        <ScrollView
          automaticallyAdjustsScrollIndicatorInsets={false}
          style={styles.list}
          keyboardShouldPersistTaps="always"
        >
          {rows.map((row) => (
            <Pressable
              key={row.key}
              accessibilityRole="button"
              accessibilityLabel={
                row.kind === "command"
                  ? `/${row.command.name}`
                  : row.kind === "file"
                    ? row.path
                    : row.kind === "chat"
                      ? `${row.chat.name}, ${chatKind(row.chat).toLowerCase()}`
                      : row.label
              }
              onPress={() => onChoose(row)}
              style={({ pressed }) => [styles.row, pressed && styles.pressed]}
            >
              {row.kind === "command" ? (
                <>
                  <Text style={styles.name} numberOfLines={1}>
                    /{row.command.name}
                    {row.command.input?.hint === undefined ? "" : ` ${row.command.input.hint}`}
                  </Text>
                  {row.command.description === undefined ? null : (
                    <Text style={styles.about} numberOfLines={1}>
                      {row.command.description}
                    </Text>
                  )}
                </>
              ) : row.kind === "chat" ? (
                <View style={styles.file}>
                  <Icon
                    name={row.chat.agent ? "person.crop.circle" : "bubble.left"}
                    size={14}
                    color={colors.muted}
                  />
                  <Text style={[styles.name, styles.chat]} numberOfLines={1}>
                    {row.chat.name}
                  </Text>
                  {row.chat.agent ? <Text style={styles.about}>Agent</Text> : null}
                </View>
              ) : row.kind === "file" ? (
                <View style={styles.file}>
                  <Icon name={row.folder ? "folder" : "doc"} size={14} color={colors.muted} />
                  <Text style={styles.name} numberOfLines={1} ellipsizeMode="head">
                    {row.path}
                  </Text>
                </View>
              ) : (
                <>
                  <View style={styles.file}>
                    <Icon name="at" size={14} color={colors.muted} />
                    <Text style={styles.name} numberOfLines={1}>
                      {row.label}
                    </Text>
                  </View>
                  {row.detail === undefined ? null : (
                    <Text style={styles.about} numberOfLines={1}>
                      {row.detail}
                    </Text>
                  )}
                </>
              )}
            </Pressable>
          ))}
        </ScrollView>
      )}
    </Glass>
  );
}

const styles = StyleSheet.create({
  panel: { borderRadius: 18, paddingVertical: 6, marginBottom: 6, overflow: "hidden" },
  head: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 4,
  },
  title: { color: colors.muted, fontSize: 12, fontWeight: "600" },
  spacer: { flex: 1 },
  list: { maxHeight: 240 },
  empty: { color: colors.muted, fontSize: 14, paddingHorizontal: 14, paddingVertical: 8 },
  row: { paddingHorizontal: 14, paddingVertical: 8, gap: 1 },
  pressed: { backgroundColor: colors.surface },
  name: { color: colors.text, fontSize: 15, flexShrink: 1 },
  chat: { flexGrow: 1 },
  about: { color: colors.muted, fontSize: 13 },
  file: { flexDirection: "row", alignItems: "center", gap: 8 },
});
