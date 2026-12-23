/**
 * A tour on screen (`PHONE_TOURS`): the screen dimmed but for the part a step points at, its words in a card beside it
 * (above a part in the lower half, below one in the upper), Next (Done on the last step) and Skip. A step whose part is
 * not on screen shows its words in the middle. `useTour().start(id)` starts one from anywhere under `TourProvider`.
 */
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Modal, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { WIDE_FROM } from "../layout";
import { colors } from "../theme";
import { readSeen, writeSeen } from "./seen";
import { measureTarget, runTourAction, type TargetRect } from "./targets";
import { type PhoneTour, phoneTour } from "./tours";

const TourContext = createContext<{ readonly start: (id: string) => void }>({
  start: () => undefined,
});

export const useTour = () => useContext(TourContext);

/** How long a step waits after its action (a panel opening) before it measures the part it points at. */
const SETTLE_MS = 450;
const PAD = 6;
/** The card's width in a wide window. */
const CARD_WIDTH = 380;

export function TourProvider({
  prepare,
  children,
}: {
  /** Brings the screen the tours point at (the chat) to the front before a tour starts. */
  readonly prepare: () => void;
  readonly children: ReactNode;
}): ReactNode {
  const [tour, setTour] = useState<PhoneTour | null>(null);
  const [index, setIndex] = useState(0);
  const [rect, setRect] = useState<TargetRect | null>(null);
  const [ready, setReady] = useState(false);
  // The latest `prepare`, so `start` stays the same function across the app's renders.
  const prepared = useRef(prepare);
  prepared.current = prepare;
  const start = useCallback((id: string) => {
    const found = phoneTour(id);
    if (found === undefined) return;
    prepared.current();
    setIndex(0);
    setTour(found);
  }, []);
  const step = tour?.steps[index] ?? null;

  useEffect(() => {
    if (step === null) return;
    let alive = true;
    setReady(false);
    // The first step waits for the chat `prepare` brought forward, a step with an action for what it opened.
    const acted = (step.before === undefined ? false : runTourAction(step.before)) || index === 0;
    const timer = setTimeout(
      () => {
        const measured = step.target === null ? Promise.resolve(null) : measureTarget(step.target);
        void measured.then((found) => {
          if (!alive) return;
          setRect(found);
          setReady(true);
        });
      },
      acted ? SETTLE_MS : 0,
    );
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [step, index]);

  const finish = useCallback(() => {
    if (tour !== null) {
      const seen = readSeen();
      if (!seen.toursDone.includes(tour.id))
        writeSeen({ ...seen, toursDone: [...seen.toursDone, tour.id] });
    }
    setTour(null);
    setRect(null);
  }, [tour]);
  const value = useMemo(() => ({ start }), [start]);

  return (
    <TourContext.Provider value={value}>
      {children}
      <Modal visible={tour !== null} transparent animationType="fade" onRequestClose={finish}>
        {tour === null || step === null || !ready ? null : (
          <Spotlight
            rect={rect}
            title={step.title}
            text={step.text}
            counter={`${index + 1} of ${tour.steps.length}`}
            last={index === tour.steps.length - 1}
            onNext={() => (index === tour.steps.length - 1 ? finish() : setIndex(index + 1))}
            onSkip={finish}
          />
        )}
      </Modal>
    </TourContext.Provider>
  );
}

function Spotlight({
  rect,
  title,
  text,
  counter,
  last,
  onNext,
  onSkip,
}: {
  readonly rect: TargetRect | null;
  readonly title: string;
  readonly text: string;
  readonly counter: string;
  readonly last: boolean;
  readonly onNext: () => void;
  readonly onSkip: () => void;
}): ReactNode {
  const { width, height } = useWindowDimensions();
  const hole =
    rect === null
      ? null
      : {
          left: Math.max(0, rect.x - PAD),
          top: Math.max(0, rect.y - PAD),
          right: Math.min(width, rect.x + rect.width + PAD),
          bottom: Math.min(height, rect.y + rect.height + PAD),
        };
  // The card goes below a part in the upper half of the screen, above one in the lower half.
  const below = hole !== null && hole.top + (hole.bottom - hole.top) / 2 < height / 2;
  // Across a phone's screen; in a wide window as wide as a phone's, beside the part it points at.
  const wide = width >= WIDE_FROM;
  const middle = hole === null ? width / 2 : (hole.left + hole.right) / 2;
  const left = Math.min(width - CARD_WIDTH - 16, Math.max(16, middle - CARD_WIDTH / 2));
  const across = wide ? { left, width: CARD_WIDTH } : { left: 16, right: 16 };
  const card =
    hole === null
      ? [styles.middle, wide && { left, right: undefined, width: CARD_WIDTH }]
      : below
        ? { position: "absolute" as const, top: hole.bottom + 12, ...across }
        : { position: "absolute" as const, bottom: height - hole.top + 12, ...across };
  return (
    <View style={StyleSheet.absoluteFill} accessibilityViewIsModal>
      {hole === null ? (
        <View style={[StyleSheet.absoluteFill, styles.dim]} />
      ) : (
        <>
          <View
            style={[
              styles.dim,
              { position: "absolute", left: 0, right: 0, top: 0, height: hole.top },
            ]}
          />
          <View
            style={[
              styles.dim,
              { position: "absolute", left: 0, right: 0, top: hole.bottom, bottom: 0 },
            ]}
          />
          <View
            style={[
              styles.dim,
              {
                position: "absolute",
                left: 0,
                width: hole.left,
                top: hole.top,
                height: hole.bottom - hole.top,
              },
            ]}
          />
          <View
            style={[
              styles.dim,
              {
                position: "absolute",
                left: hole.right,
                right: 0,
                top: hole.top,
                height: hole.bottom - hole.top,
              },
            ]}
          />
          <View
            pointerEvents="none"
            style={[
              styles.ring,
              {
                left: hole.left,
                top: hole.top,
                width: hole.right - hole.left,
                height: hole.bottom - hole.top,
              },
            ]}
          />
        </>
      )}
      <View style={[styles.card, card]} accessibilityRole="summary">
        <Text style={styles.counter}>{counter}</Text>
        <Text style={styles.title} accessibilityRole="header">
          {title}
        </Text>
        <Text style={styles.text}>{text}</Text>
        <View style={styles.buttons}>
          {last ? null : (
            <Pressable accessibilityRole="button" onPress={onSkip} hitSlop={8}>
              <Text style={styles.skip}>Skip</Text>
            </Pressable>
          )}
          <Pressable
            accessibilityRole="button"
            onPress={onNext}
            style={({ pressed }) => [styles.next, pressed && styles.pressed]}
          >
            <Text style={styles.nextText}>{last ? "Done" : "Next"}</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  dim: { backgroundColor: "rgba(0, 0, 0, 0.62)" },
  ring: { position: "absolute", borderRadius: 12, borderWidth: 2, borderColor: colors.accent },
  middle: { position: "absolute", top: "35%", left: 24, right: 24 },
  card: {
    gap: 6,
    padding: 16,
    borderRadius: 14,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  counter: { color: colors.muted, fontSize: 12 },
  title: { color: colors.text, fontSize: 17, fontWeight: "700" },
  text: { color: colors.text, fontSize: 15, lineHeight: 21 },
  buttons: {
    flexDirection: "row",
    justifyContent: "flex-end",
    alignItems: "center",
    gap: 18,
    marginTop: 6,
  },
  skip: { color: colors.muted, fontSize: 15 },
  next: {
    backgroundColor: colors.accent,
    borderRadius: 18,
    paddingHorizontal: 18,
    paddingVertical: 8,
  },
  nextText: { color: colors.onAccent, fontSize: 15, fontWeight: "600" },
  pressed: { opacity: 0.7 },
});
