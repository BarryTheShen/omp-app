/**
 * The undo line (`apps/ui/src/undoOffer.ts`) at the foot of the screen, above the keyboard, over the app's pages and
 * sheets, so nothing moves when it comes or goes: "6 chats paused · Undo". VoiceOver reads it out as it comes.
 */
import { useEffect } from "react";
import { AccessibilityInfo, Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { FadeIn, FadeOut, useAnimatedStyle } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FullWindowOverlay } from "react-native-screens";
import { pressUndo, useUndoLine } from "../../ui/src/undoOffer";
import { useKeyboardNow } from "./KeyboardNow";
import { colors } from "./theme";

/** Above the message box of a chat, and above the home indicator elsewhere. */
const FOOT = 72;

export function UndoLine() {
  const offer = useUndoLine();
  const { bottom } = useSafeAreaInsets();
  const { height } = useKeyboardNow();
  const place = useAnimatedStyle(() => ({ bottom: Math.max(height.value, bottom) + FOOT }));
  useEffect(() => {
    if (offer !== null)
      AccessibilityInfo.announceForAccessibility(
        offer.undo === null ? offer.text : `${offer.text}. Undo is available.`,
      );
  }, [offer]);
  if (offer === null) return null;
  return (
    // Not a modal one: VoiceOver would leave everything under it out.
    <FullWindowOverlay unstable_accessibilityContainerViewIsModal={false}>
      <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
        <Animated.View
          entering={FadeIn.duration(150)}
          exiting={FadeOut.duration(150)}
          pointerEvents="box-none"
          style={[styles.place, place]}
        >
          <View style={styles.line}>
            <Text style={styles.text} numberOfLines={2}>
              {offer.text}
            </Text>
            {offer.undo === null ? null : (
              <Pressable
                accessibilityRole="button"
                onPress={pressUndo}
                style={({ pressed }) => [styles.undo, pressed && styles.pressed]}
              >
                <Text style={styles.undoText}>Undo</Text>
              </Pressable>
            )}
          </View>
        </Animated.View>
      </View>
    </FullWindowOverlay>
  );
}

const styles = StyleSheet.create({
  place: { position: "absolute", left: 0, right: 0, alignItems: "center", paddingHorizontal: 16 },
  line: {
    flexDirection: "row",
    alignItems: "center",
    width: "100%",
    maxWidth: 420,
    minHeight: 48,
    paddingLeft: 16,
    paddingRight: 4,
    borderRadius: 14,
    backgroundColor: colors.text,
  },
  text: { flex: 1, paddingVertical: 8, color: colors.background, fontSize: 15 },
  undo: { minHeight: 44, minWidth: 44, justifyContent: "center", paddingHorizontal: 14 },
  undoText: {
    color: colors.background,
    fontSize: 15,
    fontWeight: "700",
    textDecorationLine: "underline",
  },
  pressed: { opacity: 0.5 },
});
