/**
 * The ＋ sheet of the message box, as the omp app's phone layout has it ("This chat"): the model (a searchable menu,
 * omp's recent models first, then each provider's), the thinking level and plan mode. Each change goes to omp at once.
 */
import type { PlanModeStatus } from "@omp-app/contracts/chat-host";
import * as Haptics from "expo-haptics";
import { useEffect, useMemo, useState } from "react";
import {
  ActionSheetIOS,
  ActivityIndicator,
  Modal,
  Pressable,
  SectionList,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import type { ChatModel } from "../../ui/src/chat/store";
import type { NativeChat } from "./chat";
import { Icon } from "./chrome";
import { modelKey as key, modelSections } from "./modelMenu";
import { colors } from "./theme";

export function ChatSheet({
  chat,
  visible,
  onClose,
  onAttach,
  onSecret,
  model,
  thinking,
  planMode,
}: {
  chat: NativeChat;
  visible: boolean;
  onClose: () => void;
  /** Photo or file: the box takes what is picked once the sheet has gone. */
  onAttach: (from: "library" | "camera" | "files") => void;
  /** Add a secret: its sheet opens once this one has gone, and its placeholder goes in at the caret. */
  onSecret: () => void;
  model: ChatModel | null;
  thinking: string | null;
  planMode: PlanModeStatus | null;
}) {
  const [picking, setPicking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (!visible) {
      setPicking(false);
      setProblem(null);
    }
  }, [visible]);

  const act = async (run: () => Promise<void>) => {
    setProblem(null);
    try {
      await run();
      void Haptics.selectionAsync();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    }
  };

  const pickThinking = async () => {
    let levels: readonly string[];
    try {
      levels = await chat.thinkingLevels();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
      return;
    }
    ActionSheetIOS.showActionSheetWithOptions(
      { title: "Thinking", options: [...levels, "Cancel"], cancelButtonIndex: levels.length },
      (index) => {
        const level = levels[index];
        if (level !== undefined) void act(() => chat.setThinking(level as never));
      },
    );
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <View style={styles.sheet}>
        {picking ? (
          <ModelPicker
            chat={chat}
            current={model}
            onBack={() => setPicking(false)}
            onPick={(next) =>
              void act(async () => {
                await chat.setModel(next);
                setPicking(false);
              })
            }
          />
        ) : (
          <>
            <View style={styles.head}>
              <Text style={styles.title}>This chat</Text>
              <Pressable accessibilityRole="button" onPress={onClose} hitSlop={10}>
                <Text style={styles.done}>Done</Text>
              </Pressable>
            </View>
            <Row label="Photo library" value="" onPress={() => onAttach("library")} />
            <Row label="Take a photo" value="" onPress={() => onAttach("camera")} />
            <Row label="File" value="" onPress={() => onAttach("files")} />
            <Row label="Add a secret" value="" onPress={onSecret} />
            <Text style={styles.group}>This chat</Text>
            <Row label="Model" value={model?.name ?? "…"} onPress={() => setPicking(true)} />
            <Row
              label="Thinking"
              value={thinking ?? "none"}
              onPress={thinking === null ? undefined : () => void pickThinking()}
            />
            {planMode?.available === false ? null : (
              <View style={styles.row}>
                <Text style={styles.label}>Plan mode</Text>
                <Switch
                  accessibilityLabel="Plan mode"
                  value={planMode?.enabled === true}
                  disabled={planMode === null}
                  onValueChange={(enabled) => void act(() => chat.setPlanMode(enabled))}
                />
              </View>
            )}
            <Text style={styles.hint}>
              Plan mode: omp plans first and changes nothing until you approve the plan.
            </Text>
          </>
        )}
        {problem === null ? null : <Text style={styles.problem}>{problem}</Text>}
      </View>
    </Modal>
  );
}

function Row({ label, value, onPress }: { label: string; value: string; onPress?: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={value === "" ? label : `${label}, ${value}`}
      disabled={onPress === undefined}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <Text style={styles.label}>{label}</Text>
      <View style={styles.value}>
        <Text style={styles.valueText} numberOfLines={1}>
          {value}
        </Text>
        {onPress === undefined ? null : (
          <Icon name="chevron.right" size={13} color={colors.muted} />
        )}
      </View>
    </Pressable>
  );
}

function ModelPicker({
  chat,
  current,
  onBack,
  onPick,
}: {
  chat: NativeChat;
  current: ChatModel | null;
  onBack: () => void;
  onPick: (model: ChatModel) => void;
}) {
  const [menu, setMenu] = useState<{
    models: readonly ChatModel[];
    recent: readonly string[];
  } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [words, setWords] = useState("");
  useEffect(() => {
    let active = true;
    chat.modelMenu().then(
      (read) => active && setMenu(read),
      (error: unknown) =>
        active && setProblem(error instanceof Error ? error.message : String(error)),
    );
    return () => {
      active = false;
    };
  }, [chat]);
  const sections = useMemo(
    () => (menu === null ? [] : modelSections(menu.models, menu.recent, words)),
    [menu, words],
  );
  return (
    <>
      <View style={styles.head}>
        <Pressable accessibilityRole="button" onPress={onBack} hitSlop={10}>
          <Text style={styles.done}>‹ This chat</Text>
        </Pressable>
        <Text style={styles.title}>Model</Text>
        <View style={styles.headSpacer} />
      </View>
      <View style={styles.search}>
        <Icon name="magnifyingglass" size={15} color={colors.muted} />
        <TextInput
          style={styles.searchInput}
          // Uncontrolled: a field given back its own text while the list re-filters lost letters typed fast.
          onChangeText={setWords}
          placeholder="Find a model"
          accessibilityLabel="Find a model"
          placeholderTextColor={colors.muted}
          autoCorrect={false}
          autoCapitalize="none"
          clearButtonMode="while-editing"
        />
      </View>
      {menu === null ? (
        problem === null ? (
          <ActivityIndicator style={styles.loading} color={colors.muted} />
        ) : (
          <Text style={styles.problem}>{problem}</Text>
        )
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={(model, index) => `${key(model)}-${index}`}
          keyboardShouldPersistTaps="handled"
          stickySectionHeadersEnabled={false}
          renderSectionHeader={({ section }) => <Text style={styles.section}>{section.title}</Text>}
          ListEmptyComponent={<Text style={styles.hint}>No model matches.</Text>}
          renderItem={({ item }) => {
            const chosen = current !== null && key(current) === key(item);
            return (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={item.name}
                accessibilityState={{ selected: chosen }}
                onPress={() => onPick(item)}
                style={({ pressed }) => [styles.row, pressed && styles.pressed]}
              >
                <View style={styles.modelText}>
                  <Text style={styles.label} numberOfLines={1}>
                    {item.name}
                  </Text>
                  <Text style={styles.modelId} numberOfLines={1}>
                    {item.id}
                  </Text>
                </View>
                {chosen ? <Icon name="checkmark" size={15} color={colors.accent} /> : null}
              </Pressable>
            );
          }}
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  sheet: { flex: 1, backgroundColor: colors.background, paddingHorizontal: 16 },
  head: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 16,
  },
  headSpacer: { width: 80 },
  title: { color: colors.text, fontSize: 17, fontWeight: "600" },
  done: { color: colors.accent, fontSize: 17, fontWeight: "600" },
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    minHeight: 50,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  pressed: { opacity: 0.6 },
  label: { color: colors.text, fontSize: 17 },
  value: { flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1 },
  valueText: { color: colors.muted, fontSize: 16, flexShrink: 1 },
  hint: { color: colors.muted, fontSize: 13, paddingVertical: 10 },
  group: {
    color: colors.muted,
    fontSize: 13,
    fontWeight: "600",
    paddingTop: 22,
    paddingBottom: 4,
  },
  problem: { color: colors.danger, fontSize: 14, paddingVertical: 10 },
  search: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: colors.surface,
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 40,
    marginBottom: 8,
  },
  searchInput: { flex: 1, color: colors.text, fontSize: 16 },
  loading: { paddingVertical: 24 },
  section: {
    color: colors.muted,
    fontSize: 13,
    fontWeight: "600",
    paddingTop: 16,
    paddingBottom: 4,
    textTransform: "capitalize",
  },
  modelText: { flex: 1, gap: 2 },
  modelId: { color: colors.muted, fontSize: 12 },
});
