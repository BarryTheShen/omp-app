/**
 * The folder at the top of the chat list, as the omp app's (`apps/ui/src/folders/FolderMenu.tsx`): the list shows its
 * chats and New chat starts one there. A tap lists the folders that have chats, the one shown first and ticked, and
 * "Open a folder…" takes any path (`~` for the home folder), which the server checks before it is chosen.
 */
import type { FolderPath } from "@omp-app/contracts";
import { ActionSheetIOS, Alert, Pressable, StyleSheet, Text, View } from "react-native";
import { folderName, shownFolder, typedFolder } from "../../ui/src/folders/folder";
import { Icon } from "./chrome";
import { colors } from "./theme";
import type { ChatList } from "./useChatList";

export function FolderPicker({ list }: { list: ChatList }) {
  const { folder, home, notice } = list;
  if (folder === null) return null;

  const typeOne = () =>
    Alert.prompt(
      "Open a folder",
      "Its chats show in the list, and New chat starts one there.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Open",
          onPress: (typed?: string) => {
            const result = typedFolder(typed ?? "", home);
            if (!result.ok) {
              Alert.alert("Could not open it", result.message);
              return;
            }
            list
              .openFolder(result.folder)
              .catch((failure: unknown) =>
                Alert.alert(
                  "Could not open it",
                  failure instanceof Error ? failure.message : String(failure),
                ),
              );
          },
        },
      ],
      "plain-text",
      "",
      "url",
    );

  const pick = () => {
    void list
      .folders()
      .catch((): readonly FolderPath[] => [])
      .then((found) => {
        const listed = [...new Set([folder, ...found])];
        const labels = listed.map(
          (each) => `${each === folder ? "✓ " : ""}${shownFolder(each, home)}`,
        );
        ActionSheetIOS.showActionSheetWithOptions(
          {
            title: "Folders with chats",
            options: [...labels, "Open a folder…", "Cancel"],
            cancelButtonIndex: labels.length + 1,
          },
          (index) => {
            if (index === labels.length) typeOne();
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
        <Text style={styles.name} numberOfLines={1}>
          {folderName(folder, home)}
        </Text>
        <Icon name="chevron.up.chevron.down" size={12} color={colors.muted} />
      </Pressable>
      {notice === null ? null : (
        <Text style={styles.notice} accessibilityRole="alert">
          {notice}
        </Text>
      )}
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
