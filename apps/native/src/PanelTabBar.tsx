/**
 * The right panel's tab bar, at its foot where the thumb is, as iOS's tab bars: the first `BAR_SLOTS` modules of the
 * person's order (icon over name, each at least 44 pt wide and 49 pt tall), then More. A tap opens a module (a light
 * tap felt); tapping the open one again takes it to its top. A swipe along the bar goes to the module beside, in the
 * person's order. Holding a tab opens Edit.
 *
 * More shows the modules that are not in the bar, each once; a tap opens one. Its Edit is the one place the order
 * changes, as iOS's own reorder screens: every module once, a row each, the first `BAR_SLOTS` under "In the bar" and
 * the rest under "More"; a row dragged up or down takes the place it is let go at, across the line into or out of the
 * bar. VoiceOver moves a row with its Move up and Move down actions.
 */
import * as Haptics from "expo-haptics";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, {
  runOnJS,
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { Icon } from "./chrome";
import {
  BAR_SLOTS,
  type DetailsTab,
  EDIT_LABEL,
  EDIT_ROW,
  editIndexAt,
  editTop,
  moveTab,
  neighbour,
  tabOf,
} from "./panelTabs";
import { usePanePlace } from "./panePlace";
import { colors } from "./theme";

/** The bar's height, as iOS's own. */
export const TABS_HIGH = 49;
/** How far a finger moves along the bar before it is a swipe to the next module, not a tap. */
const SWIPE_X = 40;
/** How long a tab is held before Edit opens. */
const HOLD_MS = 400;
/** How long a row takes to slide to its new place. */
const SLIDE_MS = 150;

/** More's sheet: shut, open on the modules past the bar, or open on Edit. */
type MoreState = "shut" | "more" | "edit";

export function PanelTabBar({
  order,
  current,
  onPick,
  onAgain,
  onReorder,
}: {
  order: readonly DetailsTab[];
  current: DetailsTab;
  onPick: (tab: DetailsTab) => void;
  /** The open module tapped again: to its top. */
  onAgain: () => void;
  onReorder: (order: readonly DetailsTab[]) => void;
}) {
  const [more, setMore] = useState<MoreState>("shut");
  const bar = order.slice(0, BAR_SLOTS);
  const inMore = !bar.includes(current);
  const step = (direction: -1 | 1): void => {
    const next = neighbour(order, current, direction);
    if (next === null) return;
    void Haptics.selectionAsync();
    onPick(next);
  };
  const swipe = Gesture.Pan()
    .activeOffsetX([-12, 12])
    .failOffsetY([-14, 14])
    .onEnd((event) => {
      if (Math.abs(event.translationX) >= SWIPE_X) runOnJS(step)(event.translationX < 0 ? 1 : -1);
    });
  const pick = (tab: DetailsTab): void => {
    void Haptics.selectionAsync();
    if (tab === current) onAgain();
    else onPick(tab);
  };
  const edit = useCallback((): void => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setMore("edit");
  }, []);
  return (
    <GestureDetector gesture={swipe}>
      <View style={styles.bar} accessibilityRole="tablist">
        {bar.map((id) => (
          <BarTab key={id} id={id} on={id === current} onPress={() => pick(id)} onHold={edit} />
        ))}
        <Pressable
          accessibilityRole="tab"
          accessibilityLabel="More panels"
          accessibilityState={{ selected: inMore }}
          onPress={() => {
            void Haptics.selectionAsync();
            setMore("more");
          }}
          onLongPress={edit}
          delayLongPress={HOLD_MS}
          style={({ pressed }) => [styles.tab, pressed && styles.pressed]}
        >
          <Icon
            name={inMore ? tabOf(current).icon : "ellipsis"}
            size={20}
            color={inMore ? colors.accent : colors.muted}
          />
          <Text style={[styles.label, inMore && styles.labelOn]} numberOfLines={1}>
            {inMore ? tabOf(current).title : "More"}
          </Text>
        </Pressable>
        <MoreSheet
          state={more}
          order={order}
          current={current}
          onState={setMore}
          onPick={(tab) => {
            setMore("shut");
            pick(tab);
          }}
          onReorder={onReorder}
        />
      </View>
    </GestureDetector>
  );
}

function BarTab({
  id,
  on,
  onPress,
  onHold,
}: {
  id: DetailsTab;
  on: boolean;
  onPress: () => void;
  /** Held: Edit opens. */
  onHold: () => void;
}) {
  const tab = tabOf(id);
  const gesture = useMemo(() => {
    const tap = Gesture.Tap().onEnd((_event, done) => {
      if (done) runOnJS(onPress)();
    });
    const hold = Gesture.LongPress()
      .minDuration(HOLD_MS)
      .onStart(() => {
        runOnJS(onHold)();
      });
    return Gesture.Exclusive(hold, tap);
  }, [onPress, onHold]);
  return (
    <GestureDetector gesture={gesture}>
      <View
        accessible
        accessibilityRole="tab"
        accessibilityLabel={tab.title}
        accessibilityHint="Touch and hold to edit the bar"
        accessibilityState={{ selected: on }}
        style={styles.tab}
      >
        <Icon name={tab.icon} size={20} color={on ? colors.accent : colors.muted} />
        <Text style={[styles.label, on && styles.labelOn]} numberOfLines={1}>
          {tab.title}
        </Text>
      </View>
    </GestureDetector>
  );
}

function MoreSheet({
  state,
  order,
  current,
  onState,
  onPick,
  onReorder,
}: {
  state: MoreState;
  order: readonly DetailsTab[];
  current: DetailsTab;
  onState: (state: MoreState) => void;
  onPick: (tab: DetailsTab) => void;
  onReorder: (order: readonly DetailsTab[]) => void;
}) {
  const editing = state === "edit";
  // In a wide window the sheet comes up inside the side panel's column, not across the window.
  const place = usePanePlace();
  const rest = order.slice(BAR_SLOTS);
  return (
    <Modal
      visible={state !== "shut"}
      transparent
      animationType="fade"
      onRequestClose={() => onState("shut")}
    >
      {/* A modal is its own window: its gestures need a root of their own. */}
      <GestureHandlerRootView style={styles.root}>
        {/* The dimmed backdrop closes More; it lies behind the sheet, not around it, so the rows stay reachable to
            VoiceOver (a labelled button around them hides them). */}
        <View style={styles.scrim}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => onState("shut")}
            accessibilityRole="button"
            accessibilityLabel="Close More"
          />
          <View style={[styles.sheet, place && { marginLeft: place.left, width: place.width }]}>
            <View style={styles.head}>
              <Text style={styles.sheetTitle} accessibilityRole="header">
                {editing ? "Edit bar" : "More"}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={editing ? "Done" : "Edit bar"}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onState(editing ? "more" : "edit");
                }}
                hitSlop={12}
              >
                <Text style={styles.headButton}>{editing ? "Done" : "Edit"}</Text>
              </Pressable>
            </View>
            {editing ? (
              <EditList order={order} current={current} onReorder={onReorder} />
            ) : (
              <View style={styles.grid}>
                {rest.map((id) => {
                  const tab = tabOf(id);
                  const on = id === current;
                  return (
                    <Pressable
                      key={id}
                      accessibilityRole="button"
                      accessibilityLabel={tab.title}
                      onPress={() => onPick(id)}
                      style={({ pressed }) => [
                        styles.tile,
                        on && styles.tileOn,
                        pressed && styles.pressed,
                      ]}
                    >
                      <Icon name={tab.icon} size={24} color={on ? colors.accent : colors.text} />
                      <Text style={[styles.tileLabel, on && styles.labelOn]} numberOfLines={1}>
                        {tab.title}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            )}
          </View>
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}

/** Edit: every module once, a row each, under "In the bar" and "More"; rows are dragged to their new places. */
function EditList({
  order,
  current,
  onReorder,
}: {
  order: readonly DetailsTab[];
  current: DetailsTab;
  onReorder: (order: readonly DetailsTab[]) => void;
}) {
  // The order as the rows show it while one is dragged (the others slide aside); the person's order once let go.
  const places = useSharedValue<readonly DetailsTab[]>(order);
  useEffect(() => {
    places.value = order;
  }, [order, places]);
  const dropped = useCallback(
    (next: readonly DetailsTab[]): void => {
      if (next.every((id, index) => order[index] === id)) return;
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      onReorder(next);
    },
    [order, onReorder],
  );
  const passed = useCallback((): void => {
    void Haptics.selectionAsync();
  }, []);
  return (
    <View style={{ height: editTop(order.length) }}>
      <Text style={[styles.editLabel, { top: 0 }]}>In the bar</Text>
      <Text style={[styles.editLabel, { top: editTop(BAR_SLOTS - 1) + EDIT_ROW }]}>More</Text>
      {order.map((id, index) => (
        <EditRow
          key={id}
          id={id}
          index={index}
          count={order.length}
          on={id === current}
          places={places}
          onPassed={passed}
          onDropped={dropped}
          onMove={(to) => onReorder(moveTab(order, id, to))}
        />
      ))}
    </View>
  );
}

function EditRow({
  id,
  index,
  count,
  on,
  places,
  onPassed,
  onDropped,
  onMove,
}: {
  id: DetailsTab;
  index: number;
  count: number;
  on: boolean;
  places: SharedValue<readonly DetailsTab[]>;
  /** The dragged row took another place. */
  onPassed: () => void;
  /** Let go: the order as the rows show it. */
  onDropped: (order: readonly DetailsTab[]) => void;
  /** VoiceOver's Move up / Move down: to place `to`. */
  onMove: (to: number) => void;
}) {
  const tab = tabOf(id);
  const dragging = useSharedValue(false);
  const top = useSharedValue(editTop(index));
  const start = useSharedValue(0);
  const gesture = useMemo(
    () =>
      Gesture.Pan()
        // The sheet does not scroll: a move up or down is this row's drag from its first points.
        .activeOffsetY([-4, 4])
        .onStart(() => {
          start.value = editTop(places.value.indexOf(id));
          top.value = start.value;
          dragging.value = true;
          runOnJS(onPassed)();
        })
        .onChange((event) => {
          top.value = start.value + event.translationY;
          const to = editIndexAt(top.value + EDIT_ROW / 2, count);
          if (to !== places.value.indexOf(id)) {
            places.value = moveTab(places.value, id, to);
            runOnJS(onPassed)();
          }
        })
        .onFinalize(() => {
          if (!dragging.value) return;
          dragging.value = false;
          runOnJS(onDropped)(places.value);
        }),
    [id, count, places, dragging, top, start, onPassed, onDropped],
  );
  const moved = useAnimatedStyle(() => {
    const at = places.value.indexOf(id);
    return {
      top: dragging.value ? top.value : withTiming(editTop(at), { duration: SLIDE_MS }),
      zIndex: dragging.value ? 2 : 1,
      transform: [{ scale: dragging.value ? 1.03 : 1 }],
      shadowOpacity: dragging.value ? 0.35 : 0,
    };
  });
  const where = index < BAR_SLOTS ? `in the bar, position ${index + 1}` : "in More";
  return (
    <GestureDetector gesture={gesture}>
      <Animated.View
        accessible
        accessibilityLabel={`${tab.title}, ${where}`}
        accessibilityActions={[
          ...(index > 0 ? [{ name: "moveUp", label: "Move up" }] : []),
          ...(index < count - 1 ? [{ name: "moveDown", label: "Move down" }] : []),
        ]}
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName === "moveUp") onMove(index - 1);
          if (event.nativeEvent.actionName === "moveDown") onMove(index + 1);
        }}
        style={[styles.row, moved]}
      >
        <Icon name={tab.icon} size={20} color={on ? colors.accent : colors.text} />
        <Text style={[styles.rowLabel, on && styles.labelOn]} numberOfLines={1}>
          {tab.title}
        </Text>
        <Icon name="line.3.horizontal" size={18} color={colors.muted} />
      </Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: "row",
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    backgroundColor: colors.background,
  },
  tab: {
    flex: 1,
    minWidth: 44,
    minHeight: TABS_HIGH,
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
    paddingTop: 6,
    paddingBottom: 4,
  },
  label: { color: colors.muted, fontSize: 10, fontWeight: "500" },
  labelOn: { color: colors.accent },
  pressed: { opacity: 0.6 },
  root: { flex: 1 },
  scrim: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.45)" },
  sheet: {
    backgroundColor: colors.background,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 16,
    paddingBottom: 40,
    gap: 12,
  },
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  sheetTitle: { color: colors.text, fontSize: 17, fontWeight: "600" },
  headButton: { color: colors.accent, fontSize: 17, fontWeight: "500" },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  tile: {
    width: "30%",
    flexGrow: 1,
    minHeight: 84,
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  tileOn: { borderColor: colors.accent },
  tileLabel: { color: colors.text, fontSize: 13 },
  editLabel: {
    position: "absolute",
    left: 4,
    height: EDIT_LABEL,
    lineHeight: EDIT_LABEL,
    color: colors.muted,
    fontSize: 13,
  },
  row: {
    position: "absolute",
    left: 0,
    right: 0,
    height: EDIT_ROW - 6,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    shadowColor: "#000",
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
  },
  rowLabel: { flex: 1, color: colors.text, fontSize: 15 },
});
