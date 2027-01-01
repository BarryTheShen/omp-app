/** The sheet every form of an agent is: Cancel at the left, the deed at the right, and what is missing over its fields. */
import { type ComponentProps, type ReactNode, useState } from "react";
import { Alert, ScrollView, StyleSheet, Text } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { kit } from "../dashboard/kit";
import { sayFailure } from "../panelReads";
import { Sheet, SheetHead } from "../Sheet";

export function FormSheet({
  onPulled,
  ...form
}: ComponentProps<typeof FormInSheet> & {
  /** The sheet pulled down, where that is not the same as Cancel. */
  onPulled?: () => void;
}) {
  return (
    <Sheet onClose={onPulled ?? form.onCancel}>
      <FormInSheet {...form} />
    </Sheet>
  );
}

/** What stands in that sheet: also in one that shows something else before, as iOS shows no sheet while one closes. */
export function FormInSheet({
  title,
  deed,
  busy = false,
  problem = null,
  typed,
  onDeed,
  onCancel,
  children,
}: {
  title: string;
  /** What the key at the right does: Save, Add, Make it. */
  deed: string;
  /** The server is asked: the key waits. */
  busy?: boolean;
  /** Why the server refused it. */
  problem?: string | null;
  /** What stands in the fields, another value with each change: what was missing is said until then. */
  typed: unknown;
  /** Does it, or gives back in words what is missing. */
  onDeed: () => string | null;
  onCancel: () => void;
  children: ReactNode;
}) {
  const [missing, setMissing] = useState<{ words: string; typed: unknown } | null>(null);
  const insets = useSafeAreaInsets();
  const said = missing !== null && Object.is(missing.typed, typed) ? missing.words : problem;
  // Its line stays, empty: the fields do not move at the first letter typed.
  const line = said ?? missing?.words ?? null;
  return (
    <>
      <SheetHead
        title={title}
        left={{ label: "Cancel", onPress: onCancel }}
        right={{
          label: deed,
          disabled: busy,
          onPress: () => {
            const words = onDeed();
            setMissing(words === null ? null : { words, typed });
          },
        }}
      />
      {line === null ? null : (
        <Text
          style={[kit.problem, styles.said, said === null && styles.empty]}
          accessibilityRole="alert"
          accessibilityElementsHidden={said === null}
        >
          {line}
        </Text>
      )}
      <ScrollView
        automaticallyAdjustsScrollIndicatorInsets={false}
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={[styles.fields, { paddingBottom: insets.bottom + 24 }]}
      >
        {children}
      </ScrollView>
    </>
  );
}

/**
 * Sends what a form held. The form is shut by then, and the page shows the change; one the server refuses says why, and
 * `again` opens the form with what was typed.
 */
export function sendForm(work: Promise<void>, again: () => void): void {
  work.catch((failure: unknown) =>
    Alert.alert("Could not save", sayFailure(failure), [
      { text: "Discard", style: "cancel" },
      { text: "Open the form", onPress: again },
    ]),
  );
}

const styles = StyleSheet.create({
  said: { paddingHorizontal: 16, paddingTop: 12 },
  empty: { opacity: 0 },
  fields: { padding: 16, gap: 18 },
});
