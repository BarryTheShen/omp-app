/**
 * The ＋ sheet of the message box, as the omp app's phone layout has it ("This chat"): the model, the thinking level and
 * plan mode; each change goes to omp at once. The model menu is the web app's (`ModelPicker.tsx`): a search, omp's roles
 * (a pick switches the chat to the role's model and level), the starred models, the recent ones, each provider's, a
 * model's roles tagged beside it, the hidden ones folded at the end, and "Roles and models…" at its foot. A star or a
 * hide is the server's, so every device lists the models alike: ☆ beside a row stars it, a touch and hold hides it.
 */
import type { PlanModeStatus, RoleModel } from "@omp-app/contracts/chat-host";
import * as Haptics from "expo-haptics";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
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
import { modelKey as key, menuSections } from "../../ui/src/models/menu";
import { modelPreferencesFor } from "../../ui/src/models/preferences";
import type { NativeChat } from "./chat";
import { Icon } from "./chrome";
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
  onRoles,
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
  /** Opens omp's roles and models (Settings → Model, its roles page); the sheet goes first. */
  onRoles: () => void;
}) {
  const [picking, setPicking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (!visible) {
      setPicking(false);
      setProblem(null);
    }
  }, [visible]);
  // omp's roles, for the Role row: read again each time the sheet opens (another chat or the terminal may change them).
  const roles = useSyncExternalStore(chat.store.subscribe, () => chat.store.getSnapshot().roles);
  useEffect(() => {
    if (visible) chat.refreshRoles().catch(() => undefined);
  }, [visible, chat]);
  // The roles whose model (and level, when they name one) the chat runs now (two roles may name the same); none when
  // it runs another model.
  const currentRoles =
    model === null
      ? []
      : roles.filter(
          (each) =>
            each.provider === model.provider &&
            each.modelId === model.id &&
            (each.thinkingLevel === null || each.thinkingLevel === thinking),
        );
  /** omp's roles in one list, as its Ctrl+P switches them: a pick takes the role's model and level. */
  const pickRole = () => {
    const words = roles.map(
      (each) =>
        `${each.role}: ${each.name}${each.thinkingLevel === null ? "" : ` · ${each.thinkingLevel}`}`,
    );
    ActionSheetIOS.showActionSheetWithOptions(
      { title: "Role", options: [...words, "Cancel"], cancelButtonIndex: words.length },
      (index) => {
        const role = roles[index];
        if (role !== undefined) void act(() => chat.applyRole(role));
      },
    );
  };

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
            onRoles={onRoles}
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
            {roles.length > 1 ? (
              <Row
                label="Role"
                value={
                  currentRoles.length === 0
                    ? "other model"
                    : currentRoles.map((each) => each.role).join(", ")
                }
                onPress={pickRole}
              />
            ) : null}
            <Row label="Model" value={model?.name ?? "…"} onPress={() => setPicking(true)} />
            <Row
              label="Thinking"
              value={thinking ?? "none"}
              onPress={thinking === null ? undefined : () => void pickThinking()}
            />
            <Row label="Roles and models" value="" onPress={onRoles} />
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

/** One row of the menu: a role (a switch to its model and level), or a model under a section. */
type MenuItem =
  | { readonly kind: "role"; readonly role: RoleModel }
  | { readonly kind: "model"; readonly model: ChatModel; readonly hidden: boolean };

function ModelPicker({
  chat,
  current,
  onBack,
  onPick,
  onRoles,
}: {
  chat: NativeChat;
  current: ChatModel | null;
  onBack: () => void;
  onPick: (model: ChatModel) => void;
  /** Opens omp's roles and models (Settings → Model). */
  onRoles: () => void;
}) {
  const [menu, setMenu] = useState<{
    models: readonly ChatModel[];
    recent: readonly string[];
  } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [words, setWords] = useState("");
  const [showHidden, setShowHidden] = useState(false);
  const store = modelPreferencesFor(chat.client);
  const preferences = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const saved = preferences.kind === "ready" ? preferences.preferences : null;
  const roles = useSyncExternalStore(chat.store.subscribe, () => chat.store.getSnapshot().roles);
  useEffect(() => {
    let active = true;
    chat.modelMenu().then(
      (read) => active && setMenu(read),
      (error: unknown) =>
        active && setProblem(error instanceof Error ? error.message : String(error)),
    );
    // omp's roles, read again too: another chat or omp's terminal may have changed them.
    chat.refreshRoles().catch(() => undefined);
    return () => {
      active = false;
    };
  }, [chat]);
  const searching = words.trim() !== "";
  const { sections, hidden } = useMemo(
    () =>
      menu === null
        ? { sections: [], hidden: [] }
        : menuSections({
            models: menu.models,
            recent: menu.recent,
            favorites: saved?.favorites ?? [],
            hidden: saved?.hidden ?? [],
            query: words,
          }),
    [menu, saved, words],
  );
  // The Roles show with two roles or more (with one there is nothing to switch to), and without a search.
  const switchable = roles.length > 1;
  const tags = useMemo(() => {
    const byModel = new Map<string, string[]>();
    if (switchable)
      for (const each of roles) {
        const model = key({ provider: each.provider, id: each.modelId });
        byModel.set(model, [...(byModel.get(model) ?? []), each.role]);
      }
    return byModel;
  }, [roles, switchable]);
  const listed: { title: string; key: string; data: MenuItem[] }[] = [
    ...(switchable && !searching
      ? [
          {
            title: "Roles",
            key: "roles",
            data: roles.map((role): MenuItem => ({ kind: "role", role })),
          },
        ]
      : []),
    ...sections.map((section) => ({
      title: section.heading,
      key: section.key,
      data: section.models.map((model): MenuItem => ({ kind: "model", model, hidden: false })),
    })),
    ...(hidden.length > 0 && (showHidden || searching)
      ? [
          {
            title: "Hidden",
            key: "hidden",
            data: hidden.map((model): MenuItem => ({ kind: "model", model, hidden: true })),
          },
        ]
      : []),
  ];
  const change = (model: string, update: { favorite?: boolean; hidden?: boolean }) => {
    void Haptics.selectionAsync();
    store
      .change(model, update)
      .catch((error: unknown) =>
        setProblem(error instanceof Error ? error.message : String(error)),
      );
  };
  const holdModel = (model: ChatModel, isHidden: boolean) =>
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title: model.name,
        options: [isHidden ? "Show in the menu" : "Hide from the menu", "Cancel"],
        cancelButtonIndex: 1,
      },
      (index) => {
        if (index === 0) change(key(model), { hidden: !isHidden });
      },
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
          automaticallyAdjustsScrollIndicatorInsets={false}
          sections={listed}
          keyExtractor={(item, index) =>
            item.kind === "role" ? `role:${item.role.role}` : `${key(item.model)}-${index}`
          }
          keyboardShouldPersistTaps="handled"
          stickySectionHeadersEnabled={false}
          renderSectionHeader={({ section }) => <Text style={styles.section}>{section.title}</Text>}
          ListEmptyComponent={<Text style={styles.hint}>No model matches.</Text>}
          ListFooterComponent={
            <>
              {hidden.length > 0 && !searching ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setShowHidden(!showHidden)}
                  style={({ pressed }) => [styles.row, pressed && styles.pressed]}
                >
                  <Text style={styles.valueText}>
                    {showHidden ? "Fold the hidden models" : `Hidden models (${hidden.length})`}
                  </Text>
                </Pressable>
              ) : null}
              <Pressable
                accessibilityRole="button"
                onPress={onRoles}
                style={({ pressed }) => [styles.row, pressed && styles.pressed]}
              >
                <Text style={styles.label}>Roles and models…</Text>
                <Icon name="chevron.right" size={13} color={colors.muted} />
              </Pressable>
            </>
          }
          renderItem={({ item }) => {
            if (item.kind === "role")
              return (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${item.role.role}: ${item.role.name}`}
                  onPress={() => {
                    onBack();
                    chat
                      .applyRole(item.role)
                      .catch((error: unknown) =>
                        setProblem(error instanceof Error ? error.message : String(error)),
                      );
                  }}
                  style={({ pressed }) => [styles.row, pressed && styles.pressed]}
                >
                  <View style={styles.modelText}>
                    <Text style={styles.label} numberOfLines={1}>
                      {item.role.role}
                    </Text>
                    <Text style={styles.modelId} numberOfLines={1}>
                      {item.role.name}
                      {item.role.thinkingLevel === undefined ? "" : ` · ${item.role.thinkingLevel}`}
                    </Text>
                  </View>
                </Pressable>
              );
            const model = item.model;
            const modelId = key(model);
            const chosen = current !== null && key(current) === modelId;
            const starred = saved?.favorites.includes(modelId) === true;
            const roleTags = tags.get(modelId) ?? [];
            return (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={model.name}
                accessibilityState={{ selected: chosen }}
                accessibilityHint="Touch and hold to hide or show it in the menu"
                onPress={() => onPick(model)}
                onLongPress={saved === null ? undefined : () => holdModel(model, item.hidden)}
                style={({ pressed }) => [styles.row, pressed && styles.pressed]}
              >
                <View style={styles.modelText}>
                  <Text style={[styles.label, item.hidden && styles.dim]} numberOfLines={1}>
                    {model.name}
                  </Text>
                  <Text style={styles.modelId} numberOfLines={1}>
                    {model.id}
                    {roleTags.length === 0 ? "" : ` · ${roleTags.join(", ")}`}
                  </Text>
                </View>
                {chosen ? <Icon name="checkmark" size={15} color={colors.accent} /> : null}
                {saved === null || item.hidden ? null : (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={starred ? `Unstar ${model.name}` : `Star ${model.name}`}
                    onPress={() => change(modelId, { favorite: !starred })}
                    hitSlop={10}
                  >
                    <Icon
                      name={starred ? "star.fill" : "star"}
                      size={16}
                      color={starred ? colors.accent : colors.muted}
                    />
                  </Pressable>
                )}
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
  dim: { opacity: 0.55 },
});
