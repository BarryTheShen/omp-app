/**
 * Open a folder, as the web app's dialog (`apps/ui/src/folders/OpenFolder.tsx`): any folder of the server's computer,
 * walked to from the one shown, or typed, whose list follows what is typed. The list's first row opens it, so that it is
 * never under the keyboard; the server is asked for the folder before it is chosen.
 */
import type { AppClient } from "@omp-app/client";
import type { FolderPath } from "@omp-app/contracts";
import { Fragment, type ReactNode, useRef, useState } from "react";
import {
  FlatList,
  Modal,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { folderName } from "../../ui/src/folders/folder";
import { useFolderBrowser } from "../../ui/src/folders/useFolderBrowser";
import { useLate } from "../../ui/src/late";
import { Icon } from "./chrome";
import { kit } from "./dashboard/kit";
import { sayFailure } from "./panelReads";
import { colors } from "./theme";
import type { ChatList } from "./useChatList";

export function FolderSheet({
  client,
  list,
  start,
  onClose,
}: {
  client: AppClient;
  list: Pick<ChatList, "home" | "openFolder">;
  start: FolderPath;
  onClose: () => void;
}) {
  const { home } = list;
  const browser = useFolderBrowser(client, start, home);
  const { way, up, folders, more, target } = browser;
  const [problem, setProblem] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const insets = useSafeAreaInsets();
  const line = useRef<ScrollViewInstance>(null);
  const go = (folder: FolderPath) => {
    setProblem(null);
    browser.go(folder);
  };
  const open = () => {
    if (opening) return;
    if (!target.ok) {
      setProblem(target.message);
      return;
    }
    setOpening(true);
    setProblem(null);
    list
      .openFolder(target.folder)
      .then(onClose, (failure: unknown) => setProblem(sayFailure(failure)))
      .finally(() => setOpening(false));
  };
  const openLabel = `Open${target.ok ? ` ${folderName(target.folder, home)}` : ""}`;
  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={styles.sheet}>
        <View style={styles.head}>
          <Text style={styles.heading} accessibilityRole="header">
            Open a folder
          </Text>
          <Pressable accessibilityRole="button" onPress={onClose} hitSlop={12}>
            <Text style={styles.cancel}>Cancel</Text>
          </Pressable>
        </View>
        <Text style={[kit.muted, styles.side]}>
          Its chats show in the list, and New chat starts one there.
        </Text>
        <TextInput
          testID="folder-field"
          accessibilityLabel="Folder path"
          style={styles.field}
          value={browser.typed}
          onChangeText={(text) => {
            browser.type(text);
            setProblem(null);
          }}
          onSubmitEditing={open}
          placeholder="Part of a name, or a path"
          placeholderTextColor={colors.muted}
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
          returnKeyType="go"
          clearButtonMode="while-editing"
        />
        <ScrollView
          ref={line}
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          style={styles.way}
          contentContainerStyle={styles.wayLine}
          // A long way shows its end.
          onContentSizeChange={() => line.current?.scrollToEnd({ animated: false })}
        >
          {way.map(({ name, folder }, at) => (
            <Fragment key={folder}>
              {at > 0 ? <Icon name="chevron.right" size={9} color={colors.muted} /> : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Go to ${name}`}
                onPress={() => go(folder)}
                hitSlop={8}
              >
                <Text style={[styles.step, at === way.length - 1 && styles.here]}>{name}</Text>
              </Pressable>
            </Fragment>
          ))}
        </ScrollView>
        {problem === null ? null : (
          <Text style={[kit.problem, styles.side]} accessibilityRole="alert">
            {problem}
          </Text>
        )}
        <FlatList
          data={folders ?? []}
          keyExtractor={({ folder }) => folder}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerStyle={{ paddingBottom: insets.bottom + 16 }}
          ListHeaderComponent={
            <>
              <Row label={openLabel} disabled={opening} onPress={open}>
                <Icon name="checkmark" size={16} color={colors.accent} />
                <Text style={[styles.name, styles.open]} numberOfLines={1}>
                  {openLabel}
                </Text>
              </Row>
              {up === null ? null : (
                <Row label="The folder above" onPress={() => go(up)}>
                  <Icon name="arrow.turn.left.up" size={16} color={colors.muted} />
                  <Text style={[styles.name, styles.dim]}>The folder above</Text>
                </Row>
              )}
            </>
          }
          renderItem={({ item: { name, folder } }) => (
            <Row label={name} onPress={() => go(folder)}>
              <Icon name="folder" size={16} color={colors.muted} />
              <Text style={[styles.name, name.startsWith(".") && styles.dim]} numberOfLines={1}>
                {name}
              </Text>
              <Icon name="chevron.right" size={11} color={colors.muted} />
            </Row>
          )}
          ListFooterComponent={
            folders === null ? (
              <Reading />
            ) : (
              <Said>
                {browser.problem ??
                  (more > 0
                    ? `And ${more} more: type part of the name.`
                    : folders.length > 0
                      ? null
                      : browser.typed.trim() === ""
                        ? "No folders in it."
                        : "No folder here has that in its name.")}
              </Said>
            )
          }
        />
      </View>
    </Modal>
  );
}

function Row({
  label,
  disabled = false,
  onPress,
  children,
}: {
  label: string;
  disabled?: boolean;
  onPress: () => void;
  children: ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.row, (pressed || disabled) && styles.pressed]}
    >
      {children}
    </Pressable>
  );
}

function Said({ children }: { children: string | null }) {
  return children === null ? null : <Text style={[kit.muted, styles.said]}>{children}</Text>;
}

/** Said once a list takes long: most are there at once. */
function Reading() {
  return <Said>{useLate() ? "Reading the folder…" : null}</Said>;
}

const styles = StyleSheet.create({
  sheet: { flex: 1, backgroundColor: colors.background, paddingTop: 16, gap: 10 },
  head: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
  },
  heading: { color: colors.text, fontSize: 17, fontWeight: "600" },
  cancel: { color: colors.accent, fontSize: 17 },
  side: { paddingHorizontal: 16 },
  field: {
    marginHorizontal: 16,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    color: colors.text,
    fontSize: 16,
  },
  way: { flexGrow: 0 },
  wayLine: { alignItems: "center", gap: 6, paddingHorizontal: 16, paddingVertical: 4 },
  step: { color: colors.muted, fontSize: 14 },
  here: { color: colors.text, fontWeight: "600" },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 46,
    paddingHorizontal: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  pressed: { backgroundColor: colors.surface },
  name: { flex: 1, color: colors.text, fontSize: 16 },
  open: { color: colors.accent, fontWeight: "600" },
  dim: { color: colors.muted },
  said: { paddingHorizontal: 16, paddingVertical: 12 },
});
