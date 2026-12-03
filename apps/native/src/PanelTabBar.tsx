/**
 * The right panel's tab bar, at its foot where the thumb is, as iOS's tab bars: the first `BAR_SLOTS` modules of the
 * person's order (icon over name, each at least 44 pt wide and 49 pt tall), then More with the rest. A tap opens a module
 * (a light tap felt); tapping the open one again takes it to its top. A long press lifts a module: dragged along the bar
 * it moves to the slot it is dropped on, dragged up off the bar it leaves it. A swipe along the bar goes to the module
 * beside, in the person's order. More holds every module: one held there is dragged onto a slot of the bar, or onto
 * another module to take its place.
 */
import * as Haptics from "expo-haptics";
import { useCallback, useMemo, useRef, useState } from "react";
import {
  type LayoutChangeEvent,
  type LayoutRectangle,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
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
  moveTab,
  neighbour,
  placeDropped,
  tabOf,
  takeOutOfBar,
} from "./panelTabs";
import { colors } from "./theme";

/** How far a finger moves along the bar before it is a swipe to the next module, not a tap. */
const SWIPE_X = 40;
/** How far up a module held in the bar is dragged before it leaves the bar when let go. */
const OFF_BAR_Y = 36;
/** How long a module is held before it lifts to be dragged. */
const LIFT_MS = 300;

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
            onTakeOut={() => {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              onReorder(takeOutOfBar(order, id));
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
          onReorder={onReorder}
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
  onTakeOut,
}: {
  id: DetailsTab;
  on: boolean;
  index: number;
  slot: number;
  onPress: () => void;
  onDrop: (to: number) => void;
  /** Dragged up off the bar and let go. */
  onTakeOut: () => void;
}) {
  const tab = tabOf(id);
  const shiftX = useSharedValue(0);
  const shiftY = useSharedValue(0);
  const lifted = useSharedValue(0);
  const gesture = useMemo(() => {
    const tap = Gesture.Tap().onEnd((_event, done) => {
      if (done) runOnJS(onPress)();
    });
    const drag = Gesture.Pan()
      .activateAfterLongPress(LIFT_MS)
      .onStart(() => {
        lifted.value = withTiming(1, { duration: 120 });
        runOnJS(Haptics.impactAsync)(Haptics.ImpactFeedbackStyle.Medium);
      })
      .onChange((event) => {
        shiftX.value = event.translationX;
        shiftY.value = Math.min(0, event.translationY);
      })
      .onEnd((event) => {
        shiftX.value = withTiming(0, { duration: 160 });
        shiftY.value = withTiming(0, { duration: 160 });
        lifted.value = withTiming(0, { duration: 160 });
        if (event.translationY <= -OFF_BAR_Y) {
          runOnJS(onTakeOut)();
          return;
        }
        const to = slot > 0 ? Math.round(index + event.translationX / slot) : index;
        runOnJS(onDrop)(Math.max(0, Math.min(BAR_SLOTS - 1, to)));
      });
    return Gesture.Exclusive(drag, tap);
  }, [index, slot, onPress, onDrop, onTakeOut, shiftX, shiftY, lifted]);
  const moved = useAnimatedStyle(() => ({
    transform: [
      { translateX: shiftX.value },
      { translateY: shiftY.value },
      { scale: 1 + lifted.value * 0.12 },
    ],
    // Up far enough to leave the bar: it fades, as what it does when let go.
    opacity: shiftY.value <= -OFF_BAR_Y ? 0.45 : 1,
    zIndex: lifted.value > 0 ? 1 : 0,
  }));
  return (
    <GestureDetector gesture={gesture}>
      <Animated.View
        accessible
        accessibilityRole="tab"
        accessibilityLabel={tab.title}
        accessibilityHint="Hold and drag along the bar to move it, or up to take it out"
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

/** A place a held module can be dropped, in the sheet's own coordinates: a bar slot (`slot:N`) or a module (`tile:ID`). */
interface Target {
  key: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The target under a point, or "" for none. */
function hit(targets: readonly Target[], x: number, y: number): string {
  "worklet";
  for (const target of targets) {
    if (x >= target.x && x <= target.x + target.w && y >= target.y && y <= target.y + target.h)
      return target.key;
  }
  return "";
}

/** A held module's copy under the finger: where it is, its size, and how lifted it is. */
interface Float {
  x: SharedValue<number>;
  y: SharedValue<number>;
  w: SharedValue<number>;
  h: SharedValue<number>;
  lift: SharedValue<number>;
  hover: SharedValue<string>;
}

/**
 * More: every module as a large tile with its name, and the bar below as its four slots. A tap opens a module; held, it
 * lifts and follows the finger: dropped on a slot it goes to that place in the bar, dropped on another module it takes
 * that module's place, dropped anywhere else nothing changes. What it would land on lights up.
 */
function MoreSheet({
  open,
  order,
  current,
  onClose,
  onPick,
  onReorder,
}: {
  open: boolean;
  order: readonly DetailsTab[];
  current: DetailsTab;
  onClose: () => void;
  onPick: (tab: DetailsTab) => void;
  onReorder: (order: readonly DetailsTab[]) => void;
}) {
  const bar = order.slice(0, BAR_SLOTS);
  const [held, setHeld] = useState<DetailsTab | null>(null);
  const [hover, setHover] = useState("");
  // Where each target is: a tile or slot's box within its row, and where the grid and the bar sit in the sheet.
  const boxes = useRef(new Map<string, LayoutRectangle>());
  const gridAt = useRef({ x: 0, y: 0 });
  const barAt = useRef({ x: 0, y: 0 });
  const targets = useSharedValue<Target[]>([]);
  const floatX = useSharedValue(0);
  const floatY = useSharedValue(0);
  const floatW = useSharedValue(0);
  const floatH = useSharedValue(0);
  const lift = useSharedValue(0);
  const hoverKey = useSharedValue("");
  // One object for the sheet's life: the tiles' gestures depend on it, and one remade while a module is held would end
  // the drag.
  const float: Float = useMemo(
    () => ({ x: floatX, y: floatY, w: floatW, h: floatH, lift, hover: hoverKey }),
    [floatX, floatY, floatW, floatH, lift, hoverKey],
  );
  const publish = useCallback((): void => {
    const next: Target[] = [];
    for (const [key, box] of boxes.current) {
      const at = key.startsWith("slot:") ? barAt.current : gridAt.current;
      next.push({ key, x: at.x + box.x, y: at.y + box.y, w: box.width, h: box.height });
    }
    targets.value = next;
  }, [targets]);
  const place = (key: string) => (event: LayoutChangeEvent) => {
    boxes.current.set(key, event.nativeEvent.layout);
    publish();
  };
  const lifted = useCallback((id: DetailsTab): void => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setHeld(id);
  }, []);
  const over = useCallback((key: string): void => {
    if (key !== "") void Haptics.selectionAsync();
    setHover(key);
  }, []);
  const dropped = useCallback(
    (id: DetailsTab, key: string): void => {
      setHeld(null);
      setHover("");
      const next = placeDropped(order, id, key === "" ? null : key);
      if (next === order) return;
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      onReorder(next);
    },
    [order, onReorder],
  );
  const copy = useAnimatedStyle(() => ({
    left: float.x.value,
    top: float.y.value,
    width: float.w.value,
    height: float.h.value,
    opacity: float.lift.value,
    transform: [{ scale: 1 + float.lift.value * 0.08 }],
  }));
  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={onClose}>
      {/* A modal is its own window: its gestures need a root of their own. */}
      <GestureHandlerRootView style={styles.root}>
        {/* The dimmed backdrop closes More; it lies behind the sheet, not around it, so the modules stay reachable to
            VoiceOver (a labelled button around them hides them). */}
        <View style={styles.scrim}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="Close More"
          />
          <View style={styles.sheet}>
            <Text style={styles.sheetTitle}>Modules</Text>
            <Text style={styles.sheetHint}>
              Tap to open · hold and drag onto the bar, or onto another to swap places
            </Text>
            <View
              style={styles.grid}
              onLayout={(event) => {
                gridAt.current = { x: event.nativeEvent.layout.x, y: event.nativeEvent.layout.y };
                publish();
              }}
            >
              {order.map((id) => (
                <Tile
                  key={id}
                  id={id}
                  on={id === current}
                  inBar={bar.includes(id)}
                  held={held === id}
                  lit={hover === `tile:${id}` && held !== id}
                  float={float}
                  targets={targets}
                  onLayout={place(`tile:${id}`)}
                  onOpen={onPick}
                  onLift={lifted}
                  onOver={over}
                  onDrop={dropped}
                />
              ))}
            </View>
            <Text style={styles.barTitle}>In the bar</Text>
            <View
              style={styles.slots}
              onLayout={(event) => {
                barAt.current = { x: event.nativeEvent.layout.x, y: event.nativeEvent.layout.y };
                publish();
              }}
            >
              {bar.map((id, index) => {
                const tab = tabOf(id);
                const lit = hover === `slot:${index}`;
                return (
                  <View
                    key={id}
                    onLayout={place(`slot:${index}`)}
                    accessibilityLabel={`Bar slot ${index + 1}: ${tab.title}`}
                    style={[styles.slot, lit && styles.slotLit]}
                  >
                    <Icon name={tab.icon} size={18} color={lit ? colors.accent : colors.muted} />
                    <Text style={[styles.label, lit && styles.labelOn]} numberOfLines={1}>
                      {tab.title}
                    </Text>
                  </View>
                );
              })}
            </View>
            {held !== null ? (
              <Animated.View pointerEvents="none" style={[styles.copy, copy]}>
                <Icon name={tabOf(held).icon} size={24} color={colors.accent} />
                <Text style={[styles.tileLabel, styles.labelOn]} numberOfLines={1}>
                  {tabOf(held).title}
                </Text>
              </Animated.View>
            ) : null}
          </View>
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}

/** One module in More: a tap opens it; held, its copy follows the finger and it waits, faded, where it was. */
function Tile({
  id,
  on,
  inBar,
  held,
  lit,
  float,
  targets,
  onLayout,
  onOpen,
  onLift,
  onOver,
  onDrop,
}: {
  id: DetailsTab;
  on: boolean;
  inBar: boolean;
  held: boolean;
  lit: boolean;
  float: Float;
  targets: SharedValue<Target[]>;
  onLayout: (event: LayoutChangeEvent) => void;
  onOpen: (id: DetailsTab) => void;
  onLift: (id: DetailsTab) => void;
  onOver: (key: string) => void;
  onDrop: (id: DetailsTab, key: string) => void;
}) {
  const tab = tabOf(id);
  // Where the held copy started (this tile's box in the sheet).
  const startX = useSharedValue(0);
  const startY = useSharedValue(0);
  const gesture = useMemo(() => {
    const tap = Gesture.Tap().onEnd((_event, done) => {
      if (done) runOnJS(onOpen)(id);
    });
    const drag = Gesture.Pan()
      .activateAfterLongPress(LIFT_MS)
      .onStart(() => {
        const box = targets.value.find((target) => target.key === `tile:${id}`);
        if (box === undefined) return;
        startX.value = box.x;
        startY.value = box.y;
        float.x.value = box.x;
        float.y.value = box.y;
        float.w.value = box.w;
        float.h.value = box.h;
        float.hover.value = "";
        float.lift.value = withTiming(1, { duration: 120 });
        runOnJS(onLift)(id);
      })
      .onChange((event) => {
        float.x.value = startX.value + event.translationX;
        float.y.value = startY.value + event.translationY;
        const key = hit(
          targets.value,
          float.x.value + float.w.value / 2,
          float.y.value + float.h.value / 2,
        );
        const found = key === `tile:${id}` ? "" : key;
        if (found !== float.hover.value) {
          float.hover.value = found;
          runOnJS(onOver)(found);
        }
      })
      .onEnd(() => {
        float.lift.value = withTiming(0, { duration: 120 });
        runOnJS(onDrop)(id, float.hover.value);
      });
    return Gesture.Exclusive(drag, tap);
  }, [id, float, targets, startX, startY, onOpen, onLift, onOver, onDrop]);
  return (
    <GestureDetector gesture={gesture}>
      <View
        onLayout={onLayout}
        accessible
        accessibilityRole="button"
        accessibilityLabel={tab.title}
        accessibilityHint={
          inBar ? "In the bar. Hold and drag to move it" : "Hold and drag it onto the bar"
        }
        style={[styles.tile, on && styles.tileOn, lit && styles.tileLit, held && styles.tileHeld]}
      >
        <Icon name={tab.icon} size={24} color={on ? colors.accent : colors.text} />
        <Text style={[styles.tileLabel, on && styles.labelOn]} numberOfLines={1}>
          {tab.title}
        </Text>
        {inBar ? <View style={styles.pinDot} /> : null}
      </View>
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
  root: { flex: 1 },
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
  tileLit: { borderColor: colors.accent, borderWidth: 2, backgroundColor: colors.surface },
  tileHeld: { opacity: 0.3 },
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
  barTitle: { color: colors.muted, fontSize: 13, marginTop: 14 },
  slots: { flexDirection: "row", gap: 8 },
  slot: {
    flex: 1,
    minHeight: 58,
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    borderStyle: "dashed",
  },
  slotLit: {
    borderColor: colors.accent,
    borderWidth: 2,
    borderStyle: "solid",
    backgroundColor: colors.surface,
  },
  copy: {
    position: "absolute",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.accent,
    backgroundColor: colors.background,
    shadowColor: "#000",
    shadowOpacity: 0.35,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
  },
});
