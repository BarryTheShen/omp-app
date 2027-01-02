/**
 * The model chip on the message box, as the desktop's model button: what the chat runs now (its role, model and thinking
 * level) in one line, and on a tap a small menu over the box: the favorite and the last used models, omp's roles as pills
 * (a tap on any of them switches the chat and closes the menu: two taps from the box), the thinking levels, a row of
 * their own, then All models (`ModelSheet`). Before it stands the mark of plan mode, which a tap turns off.
 */
import type { RoleModel } from "@omp-app/contracts/chat-host";
import * as Haptics from "expo-haptics";
import {
  type ComponentRef,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import Animated from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Lacks } from "../../ui/src/chat/harness";
import type { ChatModel } from "../../ui/src/chat/store";
import { useLacks } from "../../ui/src/chat/useLacks";
import { type MenuSection, modelKey, quickModels } from "../../ui/src/models/menu";
import { modelPreferencesFor } from "../../ui/src/models/preferences";
import { useWaitProbe } from "../../ui/src/perf/waits";
import type { NativeChat } from "./chat";
import { Icon } from "./chrome";
import { serverOrigin } from "./connection";
import { useKeyboardNow } from "./KeyboardNow";
import { boxHome } from "./keyboard";
import { gutterOf } from "./layout";
import { type KeptMenu, modelCache } from "./modelCache";
import {
  FULL_SIDES,
  lineIn,
  modelLines,
  PLAN_GAP,
  PLAN_SIDES,
  PLAN_SIGN,
  PLAN_TYPE,
  TYPE_MOST,
} from "./modelLine";
import { usePanePlace } from "./panePlace";
import { rolesInUse } from "./rolesInUse";
import { colors } from "./theme";
import { useViewJumps } from "./viewJumps";

/** The menu's width in a wide window, about a phone's. */
const MENU_WIDTH = 400;

export function ModelChip({
  chat,
  model,
  thinking,
  plans,
  onAllModels,
}: {
  chat: NativeChat;
  model: ChatModel | null;
  thinking: string | null;
  /** omp plans first (plan mode). */
  plans: boolean;
  /** The full list (`ModelSheet`). */
  onAllModels: () => void;
}) {
  const [open, setOpen] = useState(false);
  // iOS puts the keyboard away under the menu and brings it back at once as the menu goes: the box fell and leapt up
  // again (294 pt, Dec 23 and 24). It keeps its place, and the menu takes the keyboard's.
  const { hold } = useKeyboardNow();
  const letGo = useRef<(() => void) | false>(false);
  const [inItsPlace, setInItsPlace] = useState(false);
  const show = () => {
    letGo.current = hold();
    setInItsPlace(letGo.current !== false);
    setOpen(true);
  };
  const shut = () => {
    setOpen(false);
    if (letGo.current !== false) letGo.current();
    letGo.current = false;
  };
  useEffect(
    () => () => {
      if (letGo.current !== false) letGo.current();
    },
    [],
  );
  const lacks = useLacks(chat);
  const known = useSyncExternalStore(chat.store.subscribe, () => chat.store.getSnapshot().roles);
  const roles = lacks.has("roles") ? NO_ROLES : known;
  const inUse = rolesInUse(roles, model, thinking);
  // The chip changes size when its model's name loads in ("…" first): a jump the owner saw (`viewJumps.ts`). Each report
  // says which line it showed and in how many parts (role · model · level): it still flipped 42 px about once in two
  // opens after the line was kept (Dec 22), and sizes alone did not tell which part came and went.
  const shown = useRef<readonly string[]>([]);
  const describe = useCallback(() => shown.current, []);
  const jumps = useViewJumps(chat.client, "model-chip", {
    describe,
    of: chat.threadId,
    inBox: true,
  });
  const live = modelLines(
    inUse[0]?.role,
    model?.name ?? "…",
    thinking === null || thinking === "off" ? undefined : thinking,
  );
  // Until the chat's model and thinking level are in, the lines the chat last had whole: it came in two or three
  // steps ("…", the model, the role and level), and the box changed under the owner's eyes each time (282 chip jumps,
  // 45 to 210 px wide, Dec 21).
  const whole = model !== null && (thinking !== null || lacks.has("thinking"));
  const thread = chat.threadId;
  const { isNew } = chat;
  const kept = modelCache(serverOrigin()).chip(thread, isNew);
  useEffect(() => {
    if (!whole) return;
    const cache = modelCache(serverOrigin());
    const before = cache.chip(thread, false);
    if (live !== before) cache.keepChip(thread, live);
    // What a new chat begins with is what the next one starts with, too; a model picked in it later is its own.
    if (isNew && before === null && live !== cache.chip(null, true)) cache.keepChip(null, live);
  }, [whole, live, thread, isNew]);
  const lines = whole ? live : (kept ?? live);
  const [words = ""] = lines.split("\n");
  // Measured before anything is drawn, so that a line that has to be shorter is so from the start.
  const place = useRef<ComponentRef<typeof View>>(null);
  const [room, setRoom] = useState(Number.POSITIVE_INFINITY);
  useLayoutEffect(() => {
    const width = place.current?.getBoundingClientRect().width ?? 0;
    if (width > 0) setRoom(width);
  }, []);
  const { fontScale } = useWindowDimensions();
  const fits = lineIn(lines, room, fontScale, plans);
  shown.current = [
    whole ? "line-live" : kept !== null ? "line-kept" : "line-partial",
    `parts-${fits.line.split(" · ").length}`,
    roles.length > 0 ? "roles-in" : "roles-none",
  ];
  return (
    <>
      <View
        ref={place}
        style={styles.place}
        onLayout={({ nativeEvent }) => setRoom(nativeEvent.layout.width)}
      >
        {plans ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Plan mode is on. Turn off plan mode"
            onPress={() => void chat.setPlanMode(false).catch(() => undefined)}
            hitSlop={8}
            style={({ pressed }) => [
              styles.plan,
              fits.word && styles.planWord,
              pressed && styles.pressed,
            ]}
          >
            {fits.word ? (
              <Text style={styles.planText} maxFontSizeMultiplier={TYPE_MOST}>
                Plan
              </Text>
            ) : (
              <Icon name="checklist" size={15} color={colors.text} />
            )}
          </Pressable>
        ) : null}
        <Animated.View ref={jumps.ref} onLayout={jumps.onLayout} style={styles.chipWatch}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Model: ${words}. Change the role, model or thinking level`}
            onPress={() => {
              void Haptics.selectionAsync();
              show();
            }}
            hitSlop={6}
            style={({ pressed }) => [
              styles.chip,
              !fits.sign && styles.chipFull,
              pressed && styles.pressed,
            ]}
          >
            <Text
              style={styles.chipText}
              numberOfLines={1}
              maxFontSizeMultiplier={TYPE_MOST}
              // A name that needs more than all of the place: smaller type, but no smaller than usual.
              adjustsFontSizeToFit={!fits.sign}
              minimumFontScale={1 / Math.max(1, Math.min(fontScale, TYPE_MOST))}
            >
              {fits.line}
            </Text>
            {fits.sign ? (
              <Icon name="chevron.up.chevron.down" size={10} color={colors.muted} />
            ) : null}
          </Pressable>
        </Animated.View>
      </View>
      <ModelMenu
        chat={chat}
        lacks={lacks}
        model={model}
        open={open}
        roles={roles}
        inUse={inUse}
        thinking={thinking}
        inItsPlace={inItsPlace}
        onClose={shut}
        onAllModels={() => {
          shut();
          onAllModels();
        }}
      />
    </>
  );
}

const NO_ROLES: readonly RoleModel[] = [];

function ModelMenu({
  chat,
  lacks,
  model,
  open,
  roles,
  inUse,
  thinking,
  inItsPlace,
  onClose,
  onAllModels,
}: {
  chat: NativeChat;
  /** What the chat's program cannot do of what the menu offers. */
  lacks: Lacks;
  model: ChatModel | null;
  open: boolean;
  roles: readonly RoleModel[];
  inUse: readonly RoleModel[];
  thinking: string | null;
  /** The keyboard was up: the box stays over its place, where the menu stands meanwhile. */
  inItsPlace: boolean;
  onClose: () => void;
  onAllModels: () => void;
}) {
  const insets = useSafeAreaInsets();
  // In a wide window the menu stands over its own chat's box, not across the window.
  const place = usePanePlace();
  const over =
    place === null
      ? undefined
      : {
          marginHorizontal: 0,
          marginLeft: place.left + gutterOf(place.width) + 10,
          width: Math.min(MENU_WIDTH, place.width - 20),
        };
  // The menu grows or shrinks as the roles and levels read again replace those kept (`viewJumps.ts`).
  const jumps = useViewJumps(chat.client, "model-menu");
  const [levels, setLevels] = useState<readonly string[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const thinks = !lacks.has("thinking");
  const quick = useQuickModels(chat, model, open);
  useWaitProbe(chat.client, "models: thinking levels", open && thinks && levels === null, "models");
  useEffect(() => {
    if (!open) return;
    setProblem(null);
    if (!thinks) return;
    // The levels the server named for this model last show at once (over a slow link its answer takes seconds); read
    // again each time: another chat or the terminal may have changed the roles, and a new model its levels.
    const cache = modelCache(serverOrigin());
    // (Another program than omp may know other levels of the same model.)
    const { harness } = chat;
    const kept =
      harness === undefined
        ? model === null
          ? null
          : modelKey(model)
        : `${harness}:${model === null ? "" : modelKey(model)}`;
    setLevels(cache.levels(kept));
    chat.refreshRoles().catch(() => undefined);
    chat.thinkingLevels().then(
      (read) => {
        setLevels(read);
        if (kept !== null) cache.keepLevels(kept, read);
      },
      () => setLevels((shown) => shown ?? []),
    );
  }, [open, chat, model, thinks]);
  // A pick shows from the press on (`ChatStore.choose`), here and in the chip: the menu stood as it was until omp had
  // answered twice, 0.6 s and more over a slow line. What omp refuses is said where the person is by then.
  const pick = (run: () => Promise<void>, refused: (why: string) => void): void => {
    void Haptics.selectionAsync();
    setProblem(null);
    run().catch((error: unknown) =>
      refused(error instanceof Error ? error.message : String(error)),
    );
  };
  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.scrim}>
        {/* Any touch outside the menu puts it away as it lands: a tap, and a touch that starts to scroll the chat too. It
            lies behind the menu, not around it: a labelled button around the rows hides them from VoiceOver. */}
        <Pressable
          style={StyleSheet.absoluteFill}
          onPressIn={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close the model menu"
        />
        <Animated.View ref={jumps.ref} onLayout={jumps.onLayout} pointerEvents="box-none">
          <View
            style={[
              styles.menu,
              { marginBottom: inItsPlace ? insets.bottom + 12 : boxHome(insets.bottom) + 72 },
              over,
            ]}
          >
            {quick.length > 0 ? (
              // Many favorites scroll on their own: the roles and the levels stay on the screen.
              <ScrollView style={styles.models} automaticallyAdjustsScrollIndicatorInsets={false}>
                {quick.map((section) => (
                  <View key={section.key}>
                    <Text style={styles.label}>{section.heading}</Text>
                    {section.models.map((each) => {
                      const on = model !== null && modelKey(each) === modelKey(model);
                      return (
                        <Pressable
                          key={modelKey(each)}
                          accessibilityRole="button"
                          accessibilityLabel={each.name}
                          accessibilityState={{ selected: on }}
                          onPress={() => {
                            pick(
                              () => chat.setModel(each),
                              (why) => chat.store.toast(why, "error"),
                            );
                            onClose();
                          }}
                          style={({ pressed }) => [styles.model, pressed && styles.pressed]}
                        >
                          <Icon
                            name={section.key === "favorites" ? "star" : "clock"}
                            size={16}
                            color={section.key === "favorites" ? colors.accent : colors.muted}
                          />
                          <Text style={[styles.modelName, on && styles.modelOn]} numberOfLines={1}>
                            {each.name}
                          </Text>
                          {on ? <Icon name="checkmark" size={15} color={colors.accent} /> : null}
                        </Pressable>
                      );
                    })}
                  </View>
                ))}
              </ScrollView>
            ) : null}
            {roles.length > 0 ? (
              <>
                <Text style={styles.label}>Role</Text>
                {/* Every role at once, two to a row: one tap, no scrolling sideways to reach one. */}
                <View style={styles.pills}>
                  {roles.map((role) => {
                    const on = inUse.includes(role);
                    return (
                      <Pressable
                        key={role.role}
                        accessibilityRole="button"
                        accessibilityLabel={`${role.role}: ${role.name}`}
                        accessibilityState={{ selected: on }}
                        onPress={() => {
                          pick(
                            () => chat.applyRole(role),
                            (why) => chat.store.toast(why, "error"),
                          );
                          onClose();
                        }}
                        style={({ pressed }) => [
                          styles.pill,
                          on && styles.pillOn,
                          pressed && styles.pressed,
                        ]}
                      >
                        <Text style={[styles.pillRole, on && styles.pillTextOn]}>{role.role}</Text>
                        <Text style={[styles.pillModel, on && styles.pillTextOn]} numberOfLines={1}>
                          {role.name}
                          {role.thinkingLevel === null ? "" : ` · ${role.thinkingLevel}`}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </>
            ) : null}
            {thinks ? <Text style={styles.label}>Thinking</Text> : null}
            {!thinks ? null : levels === null ? (
              <ActivityIndicator color={colors.muted} style={styles.wait} />
            ) : levels.length === 0 ? (
              <Text style={styles.muted}>This model has no thinking levels.</Text>
            ) : (
              <View style={styles.segments} accessibilityRole="radiogroup">
                {levels.map((level) => {
                  const on = level === thinking;
                  return (
                    <Pressable
                      key={level}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: on }}
                      onPress={() => pick(() => chat.setThinking(level as never), setProblem)}
                      style={[styles.segment, on && styles.segmentOn]}
                    >
                      <Text
                        style={[styles.segmentText, on && styles.segmentTextOn]}
                        numberOfLines={1}
                        // Large type cut "minimal" and "medium" to their first letters.
                        adjustsFontSizeToFit
                        minimumFontScale={0.6}
                      >
                        {level}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            )}
            <Pressable
              accessibilityRole="button"
              onPress={onAllModels}
              style={({ pressed }) => [styles.model, pressed && styles.pressed]}
            >
              <Text style={styles.modelName}>All models</Text>
              <Icon name="chevron.right" size={13} color={colors.muted} />
            </Pressable>
            {problem === null ? null : <Text style={styles.problem}>{problem}</Text>}
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}

/**
 * The favorite and the last used models as the menu opened: a star or a list read anew while it is open would move the
 * rows under a finger, so they come with its next opening (a phone that has none yet takes the first list).
 */
function useQuickModels(
  chat: NativeChat,
  model: ChatModel | null,
  open: boolean,
): readonly MenuSection[] {
  const now = useEffectEvent((menu: KeptMenu | null): readonly MenuSection[] => {
    const marks = modelPreferencesFor(chat.client).getSnapshot();
    return menu === null
      ? []
      : quickModels(
          {
            ...menu,
            favorites: marks.kind === "ready" ? marks.preferences.favorites : [],
            hidden: marks.kind === "ready" ? marks.preferences.hidden : [],
          },
          model === null ? null : modelKey(model),
        );
  });
  const [shown, setShown] = useState<readonly MenuSection[]>([]);
  useLayoutEffect(() => {
    if (!open) return;
    setShown(now(modelCache(serverOrigin()).menu(chat.harness)));
    chat.modelMenu().then(
      (read) => {
        modelCache(serverOrigin()).keepMenu(read, chat.harness);
        setShown((was) => (was.length === 0 ? now(read) : was));
      },
      () => undefined,
    );
  }, [open, chat]);
  return shown;
}

const styles = StyleSheet.create({
  // All the room the row has left for the chip, which stands at its start.
  place: { flex: 1, flexDirection: "row", alignItems: "center", gap: PLAN_GAP },
  plan: {
    height: PLAN_SIGN,
    minWidth: PLAN_SIGN,
    borderRadius: PLAN_SIGN / 2,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.border,
  },
  planWord: { paddingHorizontal: PLAN_SIDES / 2 },
  planText: { color: colors.text, fontSize: PLAN_TYPE, fontWeight: "600" },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    flexShrink: 1,
    minHeight: 32,
    paddingHorizontal: 10,
    borderRadius: 16,
    backgroundColor: colors.surface,
  },
  // A model's name that needs all of the place, as beside "Plan": the sides are the name's as well.
  chipFull: { paddingHorizontal: FULL_SIDES / 2 },
  chipText: { color: colors.muted, fontSize: 13, flexShrink: 1 },
  // The chip's watcher (`viewJumps.ts`) takes the chip's place in the row, shrinking as the chip does.
  chipWatch: { flexShrink: 1 },
  pressed: { opacity: 0.6 },
  scrim: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.35)" },
  menu: {
    marginHorizontal: 10,
    padding: 14,
    gap: 6,
    borderRadius: 18,
    backgroundColor: colors.background,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  label: { color: colors.muted, fontSize: 12, fontWeight: "600", marginTop: 4 },
  models: { maxHeight: 290, flexGrow: 0 },
  model: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 44 },
  modelName: { flex: 1, color: colors.text, fontSize: 16 },
  modelOn: { fontWeight: "600" },
  pills: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    rowGap: 8,
    paddingVertical: 2,
  },
  pill: {
    width: "48.5%",
    minHeight: 48,
    justifyContent: "center",
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 14,
    backgroundColor: colors.surface,
  },
  pillOn: { backgroundColor: colors.accent },
  pillRole: { color: colors.text, fontSize: 15, fontWeight: "600" },
  pillModel: { color: colors.muted, fontSize: 12 },
  pillTextOn: { color: colors.onAccent },
  wait: { alignSelf: "flex-start", marginVertical: 8 },
  muted: { color: colors.muted, fontSize: 13 },
  segments: {
    flexDirection: "row",
    borderRadius: 10,
    backgroundColor: colors.surface,
    padding: 3,
    gap: 3,
  },
  segment: {
    flex: 1,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 8,
  },
  segmentOn: { backgroundColor: colors.background },
  segmentText: { color: colors.muted, fontSize: 13 },
  segmentTextOn: { color: colors.text, fontWeight: "600" },
  problem: { color: colors.danger, fontSize: 13 },
});
