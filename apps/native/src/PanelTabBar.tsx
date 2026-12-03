/**
 * The right panel's tab bar, at its foot where the thumb is, as iOS's tab bars: the first `BAR_SLOTS` modules of the
 * person's order (icon over name, each at least 44 pt wide and 49 pt tall), then More with the rest. A tap opens a module
 * (a light tap felt); tapping the open one again takes it to its top. A long press lifts a module: dragged along the bar
 * it moves to the slot it is dropped on. A swipe along the bar goes to the module beside, in the person's order.
 */
import * as Haptics from "expo-haptics";
import { useMemo, useState } from "react";
import { type LayoutChangeEvent, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { Icon } from "./chrome";
import { BAR_SLOTS, type DetailsTab, moveTab, neighbour, tabOf } from "./panelTabs";
import { colors } from "./theme";

/** How far a finger moves along the bar before it is a swipe to the next module, not a tap. */
const SWIPE_X = 40;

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
  const [slot, setSlot] = useState(0);
  const [more, setMore] = useState(false);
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
  return (
    <GestureDetector gesture={swipe}>
      <View
        style={styles.bar}
        accessibilityRole="tablist"
        onLayout={(event: LayoutChangeEvent) =>
          setSlot(event.nativeEvent.layout.width / (BAR_SLOTS + 1))
        }
      >
        {bar.map((id, index) => (
          <BarTab
            key={id}
            id={id}
            on={id === current}
            index={index}
            slot={slot}
            onPress={() => pick(id)}
            onDrop={(to) => {
              if (to === index) return;
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              onReorder(moveTab(order, id, to));
            }}
          />
        ))}
        <Pressable
          accessibilityRole="tab"
          accessibilityLabel="More modules"
          accessibilityState={{ selected: inMore }}
          onPress={() => {
            void Haptics.selectionAsync();
            setMore(true);
          }}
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
          open={more}
          order={order}
          current={current}
          onClose={() => setMore(false)}
          onPick={(tab) => {
            setMore(false);
            pick(tab);
          }}
          onPin={(tab) => {
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            onReorder(moveTab(order, tab, BAR_SLOTS - 1));
          }}
        />
      </View>
    </GestureDetector>
  );
}

function BarTab({
  id,
  on,
  index,
  slot,
  onPress,
  onDrop,
}: {
  id: DetailsTab;
  on: boolean;
  index: number;
  slot: number;
  onPress: () => void;
  onDrop: (to: number) => void;
}) {
  const tab = tabOf(id);
  const shift = useSharedValue(0);
  const lifted = useSharedValue(0);
  const gesture = useMemo(() => {
    const tap = Gesture.Tap().onEnd((_event, done) => {
      if (done) runOnJS(onPress)();
    });
    const drag = Gesture.Pan()
      .activateAfterLongPress(350)
      .onStart(() => {
        lifted.value = withTiming(1, { duration: 120 });
        runOnJS(Haptics.impactAsync)(Haptics.ImpactFeedbackStyle.Medium);
      })
      .onChange((event) => {
        shift.value = event.translationX;
      })
      .onEnd((event) => {
        const to = slot > 0 ? Math.round(index + event.translationX / slot) : index;
        shift.value = withTiming(0, { duration: 160 });
        lifted.value = withTiming(0, { duration: 160 });
        runOnJS(onDrop)(Math.max(0, Math.min(BAR_SLOTS - 1, to)));
      });
    return Gesture.Exclusive(drag, tap);
  }, [index, slot, onPress, onDrop, shift, lifted]);
  const moved = useAnimatedStyle(() => ({
    transform: [{ translateX: shift.value }, { scale: 1 + lifted.value * 0.12 }],
    zIndex: lifted.value > 0 ? 1 : 0,
  }));
  return (
    <GestureDetector gesture={gesture}>
      <Animated.View
        accessible
        accessibilityRole="tab"
        accessibilityLabel={tab.title}
        accessibilityHint="Hold and drag to move it along the bar"
        accessibilityState={{ selected: on }}
        style={[styles.tab, moved]}
      >
        <Icon name={tab.icon} size={20} color={on ? colors.accent : colors.muted} />
        <Text style={[styles.label, on && styles.labelOn]} numberOfLines={1}>
          {tab.title}
        </Text>
      </Animated.View>
    </GestureDetector>
  );
}

/** More: every module as a large tile with its name; a tap opens it, a long press puts it in the bar. */
function MoreSheet({
  open,
  order,
  current,
  onClose,
  onPick,
  onPin,
}: {
  open: boolean;
  order: readonly DetailsTab[];
  current: DetailsTab;
  onClose: () => void;
  onPick: (tab: DetailsTab) => void;
  onPin: (tab: DetailsTab) => void;
}) {
  const bar = order.slice(0, BAR_SLOTS);
  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.scrim} onPress={onClose} accessibilityLabel="Close More">
        <Pressable style={styles.sheet} onPress={() => undefined}>
          <Text style={styles.sheetTitle}>Modules</Text>
          <Text style={styles.sheetHint}>Tap to open · hold to put it in the bar</Text>
          <View style={styles.grid}>
            {order.map((id) => {
              const tab = tabOf(id);
              const on = id === current;
              return (
                <Pressable
                  key={id}
                  accessibilityRole="button"
                  accessibilityLabel={tab.title}
                  accessibilityHint={bar.includes(id) ? "In the bar" : "Hold to put it in the bar"}
                  onPress={() => onPick(id)}
                  onLongPress={() => onPin(id)}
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
                  {bar.includes(id) ? <View style={styles.pinDot} /> : null}
                </Pressable>
              );
            })}
          </View>
        </Pressable>
      </Pressable>
    </Modal>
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
    minHeight: 49,
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
    paddingTop: 6,
    paddingBottom: 4,
  },
  label: { color: colors.muted, fontSize: 10, fontWeight: "500" },
  labelOn: { color: colors.accent },
  pressed: { opacity: 0.6 },
  scrim: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.45)" },
  sheet: {
    backgroundColor: colors.background,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 16,
    paddingBottom: 40,
    gap: 6,
  },
  sheetTitle: { color: colors.text, fontSize: 17, fontWeight: "600" },
  sheetHint: { color: colors.muted, fontSize: 13, marginBottom: 8 },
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
  pinDot: {
    position: "absolute",
    top: 8,
    right: 8,
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.accent,
  },
});
