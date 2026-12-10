import type { ReactNode } from "react";
import { type StyleProp, StyleSheet, Text, type TextStyle, View } from "react-native";
import { tokensIn } from "../../ui/src/chat/boxTokens";
import { colors, translucent } from "./theme";

/**
 * The chips behind a box's pointers (a picture's `[Image #N, WxH]`, a secret's placeholder, a mention the box put in),
 * as the web's box marks them (`ui/src/chat/boxMarks.tsx`): a layer under the field holding the same text in clear
 * ink, each pointer on the accent at 22%, so it reads as one piece rather than text to edit; the field keeps it whole
 * (`wholePointers.ts`). The field keeps its `value`: text given to it as styled children resets the caret as it is
 * typed in (2026-12-04). `textStyle` is the field's own font and padding; `offset` how far its text has scrolled.
 */
export function BoxMarks({
  text,
  known,
  textStyle,
  offset,
}: {
  text: string;
  known: Iterable<string>;
  textStyle: StyleProp<TextStyle>;
  offset: number;
}): ReactNode {
  const marks = tokensIn(text, [...known]);
  if (marks.length === 0) return null;
  const parts: ReactNode[] = [];
  let at = 0;
  for (const mark of marks) {
    if (mark.start > at) parts.push(text.slice(at, mark.start));
    parts.push(
      <Text key={mark.start} style={{ backgroundColor: translucent(colors.accent, 0.22) }}>
        {text.slice(mark.start, mark.end)}
      </Text>,
    );
    at = mark.end;
  }
  parts.push(text.slice(at));
  return (
    <View pointerEvents="none" style={styles.layer}>
      <Text style={[textStyle, styles.clear, { transform: [{ translateY: -offset }] }]}>
        {parts}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  layer: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, overflow: "hidden" },
  clear: { color: "transparent" },
});
