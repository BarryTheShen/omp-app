/**
 * The folder at the top of the chat list, as the omp app's (`apps/ui/src/folders/FolderMenu.tsx`): the list shows its
 * chats and New chat starts one there. A tap lists the folders that have chats, the one shown first and ticked, and
 * "Open a folder…" opens any other (`FolderSheet`).
 */

import type { AppClient } from "@omp-app/client";
import type { FolderPath } from "@omp-app/contracts";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { folderName, shownFolder } from "../../ui/src/folders/folder";
import { showSheet } from "./actionSheet";
import { Icon } from "./chrome";
import { FolderSheet } from "./FolderSheet";
import { colors } from "./theme";
import type { ChatList } from "./useChatList";

export function FolderPicker({ client, list }: { client: AppClient; list: ChatList }) {
  const { folder, home, notice } = list;
  const [opening, setOpening] = useState(false);
  if (folder === null) return null;

  const pick = () => {
    void list
      .folders()
      .catch((): readonly FolderPath[] => [])
      .then((found) => {
        const listed = [...new Set([folder, ...found])];
        const labels = listed.map(
          (each) => `${each === folder ? "✓ " : ""}${shownFolder(each, home)}`,
        );
        showSheet(
          {
            title: "Folders with chats",
            options: [...labels, "Open a folder…", "Cancel"],
            cancelButtonIndex: labels.length + 1,
          },
          (index) => {
            if (index === labels.length) setOpening(true);
            const chosen = listed[index];
            if (chosen !== undefined && chosen !== folder) list.chooseFolder(chosen);
          },
        );
      });
  };

  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Folder: ${shownFolder(folder, home)}`}
        onPress={pick}
        style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      >
        <Icon name="folder" size={16} color={colors.muted} />
        {/* One word mostly, which a second line would break within: at a large type it gets smaller instead. */}
        <Text style={styles.name} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5}>
          {folderName(folder, home)}
        </Text>
        <Icon name="chevron.up.chevron.down" size={12} color={colors.muted} />
      </Pressable>
      {notice === null ? null : (
        <Text style={styles.notice} accessibilityRole="alert">
          {notice}
        </Text>
      )}
      {opening ? (
        <FolderSheet
          client={client}
          home={home}
          start={folder}
          onOpen={list.openFolder}
          onClose={() => setOpening(false)}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginHorizontal: 8,
    paddingHorizontal: 10,
    minHeight: 40,
    borderRadius: 10,
  },
  pressed: { backgroundColor: colors.surface },
  name: { flex: 1, color: colors.text, fontSize: 15, fontWeight: "600" },
  notice: { color: colors.danger, fontSize: 12, paddingHorizontal: 18, paddingBottom: 6 },
});
