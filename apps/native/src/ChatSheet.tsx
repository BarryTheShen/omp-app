/**
 * The ＋ sheet of the message box, as the omp app's phone layout has it ("This chat"): attachments, the model and plan
 * mode; each change goes to omp at once. The role and the thinking level are on the box's model chip (`ModelChip`). The
 * model menu is the web app's (`ModelPicker.tsx`): a search, omp's roles (a pick switches the chat to the role's model
 * and level), the starred models, the recent ones, each provider's, a model's roles tagged beside it, the hidden ones
 * folded at the end, and "Roles and models…" at its foot. A star or a hide is the server's, so every device lists the
 * models alike: ☆ beside a row stars it, a touch and hold hides it. The chip's All models… opens the sheet on it.
 */

import type { PlanModeStatus, RoleModel } from "@omp-app/contracts/chat-host";
import * as Haptics from "expo-haptics";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  SectionList,
  StyleSheet,
  Text,
  View,
} from "react-native";
import type { ChatModel } from "../../ui/src/chat/store";
import { useLacks } from "../../ui/src/chat/useLacks";
import { modelKey as key, menuSections } from "../../ui/src/models/menu";
import { modelPreferencesFor } from "../../ui/src/models/preferences";
import { useWaitProbe } from "../../ui/src/perf/waits";
import { AppSwitch } from "./AppSwitch";
import { showSheet } from "./actionSheet";
import type { NativeChat } from "./chat";
import { Icon } from "./chrome";
import { serverOrigin } from "./connection";
import { useKeyboardPlaceHeld } from "./KeyboardNow";
import { modelCache } from "./modelCache";
import { SearchField } from "./SearchField";
import { Sheet, SheetHead } from "./Sheet";
import { colors } from "./theme";

export function ChatSheet({
  chat,
  visible,
  onClose,
  model,
  planMode,
  onRoles,
  onSignIn,
  startPicking = false,
}: {
  chat: NativeChat;
  visible: boolean;
  onClose: () => void;
  model: ChatModel | null;
  /** Open on the model menu (the chip's All models…), not on the sheet's rows. */
  startPicking?: boolean;
  planMode: PlanModeStatus | null;
  /** Opens omp's roles and models (Settings → Model, its roles page); the sheet goes first. */
  onRoles: () => void;
  /** Opens the sign-in of the chat's program (Settings → Providers); absent where it has none. */
  onSignIn: (() => void) | undefined;
}) {
  useKeyboardPlaceHeld(visible);
  const lacks = useLacks(chat);
  const [picking, setPicking] = useState(false);
  /** The model just picked, until the chat has taken it. */
  const [picked, setPicked] = useState<ChatModel | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (!visible) {
      setPicking(false);
      setProblem(null);
    } else if (startPicking) setPicking(true);
  }, [visible, startPicking]);

  const act = async (run: () => Promise<void>) => {
    setProblem(null);
    try {
      await run();
      void Haptics.selectionAsync();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <Sheet visible={visible} onClose={onClose}>
      <SheetHead
        title={picking ? "Model" : "This chat"}
        left={picking ? { label: "‹ This chat", onPress: () => setPicking(false) } : undefined}
        right={{ label: "Done", onPress: onClose }}
      />
      <View style={styles.body}>
        {picking ? (
          <ModelPicker
            chat={chat}
            current={picked ?? model}
            onRole={(role) => {
              setPicking(false);
              // From here: the list, gone by then, could not say that it did not go through.
              void act(() => chat.applyRole(role));
            }}
            onPick={(next) => {
              // Its mark moves at the press; the list goes once the chat has taken it, and stays to say why not.
              setPicked(next);
              void act(async () => {
                await chat.setModel(next);
                setPicking(false);
              }).finally(() => setPicked(null));
            }}
            onRoles={onRoles}
            onSignIn={onSignIn}
          />
        ) : (
          <>
            <Row label="Model" value={model?.name ?? "…"} onPress={() => setPicking(true)} />
            {lacks.has("roles") ? null : (
              <Row label="Roles and models" value="" onPress={onRoles} />
            )}
            {planMode?.available === false || lacks.has("plan") ? null : (
              <View style={styles.row}>
                {/* The switch says it: two things named alike, one of which does nothing, are one too many. */}
                <Text accessible={false} style={styles.label}>
                  Plan mode
                </Text>
                <AppSwitch
                  accessibilityLabel="Plan mode"
                  value={planMode?.enabled === true}
                  onValueChange={(enabled) => act(() => chat.setPlanMode(enabled))}
                />
              </View>
            )}
            {lacks.has("plan") ? null : (
              <Text style={styles.hint}>
                Plan mode: the chat plans first and changes nothing until you approve the plan.
              </Text>
            )}
          </>
        )}
        {problem === null ? null : <Text style={styles.problem}>{problem}</Text>}
      </View>
    </Sheet>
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
  onRole,
  onPick,
  onRoles,
  onSignIn,
}: {
  chat: NativeChat;
  current: ChatModel | null;
  onRole: (role: RoleModel) => void;
  onPick: (model: ChatModel) => void;
  /** Opens omp's roles and models (Settings → Model). */
  onRoles: () => void;
  /** Opens the sign-in of the chat's program (Settings → Providers); absent where it has none. */
  onSignIn: (() => void) | undefined;
}) {
  // The list the server sent last shows at once; its answer replaces it (over a slow link it takes seconds).
  const [menu, setMenu] = useState<{
    models: readonly ChatModel[];
    recent: readonly string[];
  } | null>(() => modelCache(serverOrigin()).menu(chat.harness));
  /** The server's list came: until then what shows may be an older one, and a search in it proves nothing. */
  const [answered, setAnswered] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [words, setWords] = useState("");
  const [showHidden, setShowHidden] = useState(false);
  useWaitProbe(chat.client, "models: list", menu === null && problem === null, "models");
  const store = modelPreferencesFor(chat.client);
  const preferences = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const saved = preferences.kind === "ready" ? preferences.preferences : null;
  const lacksRoles = useLacks(chat).has("roles");
  const roles = useSyncExternalStore(chat.store.subscribe, () => chat.store.getSnapshot().roles);
  useEffect(() => {
    let active = true;
    chat.modelMenu().then(
      (read) => {
        modelCache(serverOrigin()).keepMenu(read, chat.harness);
        if (!active) return;
        setMenu(read);
        setAnswered(true);
      },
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
  const switchable = roles.length > 1 && !lacksRoles;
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
    // The chat's own model, first of all.
    ...(current !== null && !searching
      ? [
          {
            title: "In use",
            key: "in-use",
            data: [{ kind: "model", model: current, hidden: false } satisfies MenuItem],
          },
        ]
      : []),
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
        Alert.alert("Not saved", error instanceof Error ? error.message : String(error)),
      );
  };
  const holdModel = (model: ChatModel, isHidden: boolean) =>
    showSheet(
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
      <SearchField words="Find a model" style={styles.search} onQuery={setWords} />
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
          keyboardDismissMode="on-drag"
          stickySectionHeadersEnabled={false}
          renderSectionHeader={({ section }) => <Text style={styles.section}>{section.title}</Text>}
          ListEmptyComponent={
            answered && menu.models.length === 0 && onSignIn !== undefined ? (
              <>
                <Text style={styles.hint}>Nobody is signed in to a provider yet.</Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={onSignIn}
                  style={({ pressed }) => [styles.row, pressed && styles.pressed]}
                >
                  <Text style={styles.label}>Sign in</Text>
                  <Icon name="chevron.right" size={13} color={colors.muted} />
                </Pressable>
              </>
            ) : (
              <Text style={styles.hint}>
                {answered || problem !== null ? "No model matches." : "Checking for new models…"}
              </Text>
            )
          }
          ListFooterComponent={
            <>
              {/* The list of before shows; the newest could not be read. */}
              {problem === null ? null : <Text style={styles.problem}>{problem}</Text>}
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
              {lacksRoles ? null : (
                <Pressable
                  accessibilityRole="button"
                  onPress={onRoles}
                  style={({ pressed }) => [styles.row, pressed && styles.pressed]}
                >
                  <Text style={styles.label}>Roles and models…</Text>
                  <Icon name="chevron.right" size={13} color={colors.muted} />
                </Pressable>
              )}
            </>
          }
          renderItem={({ item }) => {
            if (item.kind === "role")
              return (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${item.role.role}: ${item.role.name}`}
                  onPress={() => onRole(item.role)}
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
  body: { flex: 1, paddingHorizontal: 16 },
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
  problem: { color: colors.danger, fontSize: 14, paddingVertical: 10 },
  search: { marginTop: 12, marginBottom: 8 },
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
