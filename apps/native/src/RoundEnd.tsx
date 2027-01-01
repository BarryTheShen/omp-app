/**
 * The end of a round of questions (`QuestionRound.tsx`): paper over the whole screen, "All done", how many there were
 * and how long they took. With nothing answered it only says so. With Reduce Motion the paper lies still.
 */
import * as Haptics from "expo-haptics";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import Animated, {
  Easing,
  FadeInDown,
  type SharedValue,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { CONFETTI_S, confetti, type Piece, pieceAt } from "../../ui/src/panels/workbench/confetti";
import { endWords, type Round, thingsToDo } from "../../ui/src/panels/workbench/round";
import { Icon } from "./chrome";
import { colors } from "./theme";

const WARM = ["#ffb35c", "#ff8a65", "#ffd76a"];

export function RoundEnd({
  round,
  oneChat,
  toDo,
  onToDo,
  onDone,
}: {
  round: Round;
  /** It asked one chat's questions. */
  oneChat: boolean;
  /** How many things the person has to do themselves are left. */
  toDo: number;
  onToDo: () => void;
  onDone: () => void;
}) {
  const { cheer, title, line, away } = endWords(round, oneChat);
  const ring = useSharedValue(0);
  useEffect(() => {
    if (!cheer) return;
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    ring.value = withSpring(1, { damping: 9, stiffness: 140, mass: 1 });
  }, [cheer, ring]);
  const ringStyle = useAnimatedStyle(() => ({ transform: [{ scale: ring.value }] }));
  return (
    <View style={styles.end}>
      <View style={styles.middle}>
        {cheer ? (
          <Animated.View style={[styles.ring, ringStyle]}>
            <Icon name="checkmark" size={46} color={colors.onAccent} />
          </Animated.View>
        ) : null}
        <Animated.Text
          entering={FadeInDown.delay(cheer ? 140 : 0).duration(300)}
          accessibilityRole="header"
          style={[styles.title, !cheer && styles.titleQuiet]}
        >
          {title}
        </Animated.Text>
        {line === null ? null : (
          <Animated.Text entering={FadeInDown.delay(260).duration(300)} style={styles.line}>
            {line}
          </Animated.Text>
        )}
        {away === null ? null : (
          <Animated.Text entering={FadeInDown.delay(360).duration(300)} style={styles.away}>
            {away}
          </Animated.Text>
        )}
      </View>
      {toDo === 0 ? null : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={thingsToDo(toDo)}
          onPress={onToDo}
          style={({ pressed }) => [styles.toDo, pressed && styles.pressed]}
        >
          <Text style={styles.toDoText}>{thingsToDo(toDo)}</Text>
          <Icon name="chevron.right" size={12} color={colors.muted} />
        </Pressable>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Done"
        onPress={onDone}
        style={({ pressed }) => [styles.done, pressed && styles.pressed]}
      >
        <Text style={styles.doneText}>Done</Text>
      </Pressable>
    </View>
  );
}

/** The paper, over everything on the screen; it takes no touch. */
export function Confetti() {
  const screen = useWindowDimensions();
  const still = useReducedMotion();
  const [pieces] = useState(() =>
    confetti(screen, [colors.accent, colors.warning, colors.danger, ...WARM]),
  );
  const time = useSharedValue(0);
  const [over, setOver] = useState(false);
  useEffect(() => {
    if (still) return;
    time.value = withTiming(CONFETTI_S, {
      duration: CONFETTI_S * 1_000,
      easing: Easing.linear,
    });
    const later = setTimeout(() => setOver(true), CONFETTI_S * 1_000 + 200);
    return () => clearTimeout(later);
  }, [still, time]);
  if (over) return null;
  return (
    <View
      style={StyleSheet.absoluteFill}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {pieces.map((piece, at) =>
        still ? (
          <View
            // biome-ignore lint/suspicious/noArrayIndexKey: the pieces never move among themselves
            key={at}
            style={[
              styles.piece,
              paper(piece),
              {
                left: piece.lies.x,
                top: piece.lies.y,
                transform: [{ rotate: `${piece.turned}deg` }],
              },
            ]}
          />
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: as above
          <Falling key={at} piece={piece} time={time} />
        ),
      )}
    </View>
  );
}

const paper = ({ width, height, color }: Piece) => ({ width, height, backgroundColor: color });

function Falling({ piece, time }: { piece: Piece; time: SharedValue<number> }) {
  const style = useAnimatedStyle(() => {
    const { x, y, turn, flip, opacity } = pieceAt(piece, time.value);
    return {
      opacity,
      transform: [{ translateX: x }, { translateY: y }, { rotate: `${turn}deg` }, { scaleY: flip }],
    };
  });
  return <Animated.View style={[styles.piece, paper(piece), style]} />;
}

const styles = StyleSheet.create({
  end: { flex: 1, paddingHorizontal: 20 },
  middle: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12 },
  ring: {
    width: 104,
    height: 104,
    borderRadius: 52,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 16,
    backgroundColor: colors.accent,
  },
  title: { color: colors.text, fontSize: 40, fontWeight: "800", textAlign: "center" },
  titleQuiet: { fontSize: 28, fontWeight: "700" },
  line: { color: colors.text, fontSize: 18, lineHeight: 25, textAlign: "center" },
  away: { color: colors.muted, fontSize: 16, lineHeight: 22, textAlign: "center" },
  toDo: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    minHeight: 56,
    marginBottom: 10,
    borderRadius: 16,
    backgroundColor: colors.surface,
  },
  toDoText: { color: colors.text, fontSize: 17, fontWeight: "500" },
  done: {
    minHeight: 56,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 8,
    backgroundColor: colors.accent,
  },
  doneText: { color: colors.onAccent, fontSize: 18, fontWeight: "700" },
  pressed: { opacity: 0.7 },
  piece: { position: "absolute", left: 0, top: 0, borderRadius: 1.5 },
});
