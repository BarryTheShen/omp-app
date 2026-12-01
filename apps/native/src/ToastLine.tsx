/**
 * One of omp's status lines, or the app's own (an action that failed), above the message box for a moment, as the web
 * app shows the chat's toast: a success for 2.2 s, anything else for 5.2 s; a tap puts it away.
 */
import { useEffect, useRef } from "react";
import { Pressable, StyleSheet, Text } from "react-native";
import type { ChatToast } from "../../ui/src/chat/store";
import { Glass } from "./chrome";
import { colors } from "./theme";

const SHOWN_MS = { success: 2200, other: 5200 } as const;

export function ToastLine({ toast, onDone }: { toast: ChatToast; onDone: (id: number) => void }) {
  // The timer runs once per toast: the chat redraws while it streams, with a new `onDone` each time.
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    const timer = setTimeout(
      () => done.current(toast.id),
      toast.tone === "success" ? SHOWN_MS.success : SHOWN_MS.other,
    );
    return () => clearTimeout(timer);
  }, [toast]);
  const tone =
    toast.tone === "error"
      ? colors.danger
      : toast.tone === "warning"
        ? colors.warning
        : colors.text;
  return (
    <Pressable
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      onPress={() => onDone(toast.id)}
      style={styles.wrap}
    >
      <Glass style={styles.toast}>
        <Text style={[styles.text, { color: tone }]}>{toast.text}</Text>
      </Glass>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { alignSelf: "center", maxWidth: "92%", marginBottom: 6 },
  toast: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 12 },
  text: { fontSize: 14 },
});
