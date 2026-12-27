/**
 * A file's text in a fixed-width face, as a list of blocks of lines (`textBlocks`), so a long file opens as fast as a
 * short one: only the blocks near the screen are drawn. Code shows in one colour at once and takes the web app's colours
 * (`syntax.ts`) a moment later, block by block; coloured whole before it was shown, 50 KB held the app for 0.2 s.
 * Unwrapped, the list is as wide as its longest line and scrolls sideways.
 */
import { FlashList, useRecyclingState } from "@shopify/flash-list";
import { useEffect, useMemo, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { type CodeRun, codeLines, languageOf, type SyntaxRole, textBlocks } from "./syntax";
import { colors, webLook } from "./theme";
import { useToTop } from "./toTop";

const FONT = 12.5;
/** Menlo's letters are this wide for their size; what is not ASCII may be twice as wide. */
const LETTER = FONT * 0.6022;
const PADDING = 12;
/** Longer lines wrap all the same (a program made small is one line of a megabyte). */
const WIDEST = 20_000;

/** A run's colour: the theme's code colour for its role, the text's own when the theme has none (an older kept theme). */
export function runColor(role: SyntaxRole | null): string {
  if (role === null) return colors.text;
  const name =
    role === "addition" ? "--ok-ink" : role === "deletion" ? "--bad-ink" : `--syn-${role}`;
  const value = webLook()[name];
  return value !== undefined && /^(#|rgb)/.test(value) ? value : colors.text;
}

function widthOf(text: string): number {
  let widest = 0;
  for (const line of text.split("\n")) {
    const wide = line.match(/[^\0-\x7f]/g)?.length ?? 0;
    widest = Math.max(widest, line.length + wide);
  }
  return Math.min(WIDEST, Math.ceil(widest * LETTER) + 2 * PADDING + 1);
}

export function CodeView({ text, wrap, name }: { text: string; wrap: boolean; name: string }) {
  const atTop = useToTop();
  const blocks = useMemo(() => textBlocks(text), [text]);
  const language = languageOf(name);
  const [height, setHeight] = useState(0);
  const width = useMemo(() => (wrap ? null : widthOf(text)), [text, wrap]);
  const list = (
    <FlashList
      automaticallyAdjustsScrollIndicatorInsets={false}
      scrollsToTop={atTop}
      data={blocks}
      keyExtractor={(_, at) => String(at)}
      renderItem={({ item }) => <Block text={item} language={language} />}
      contentContainerStyle={styles.page}
    />
  );
  if (width === null) return list;
  return (
    <ScrollView
      automaticallyAdjustsScrollIndicatorInsets={false}
      horizontal
      onLayout={({ nativeEvent }) => setHeight(nativeEvent.layout.height)}
    >
      {height === 0 ? null : <View style={{ width, height }}>{list}</View>}
    </ScrollView>
  );
}

function Block({ text, language }: { text: string; language: string }) {
  const [runs, setRuns] = useRecyclingState<readonly (readonly CodeRun[])[] | null>(null, [
    text,
    language,
  ]);
  useEffect(() => {
    // In a turn of its own: the text is drawn first, and a finger that scrolls past goes before the colours.
    const timer = setTimeout(() => setRuns(codeLines(text, language)), 0);
    return () => clearTimeout(timer);
  }, [text, language, setRuns]);
  return (
    <Text selectable style={styles.code}>
      {runs === null
        ? text
        : runs.map((line, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the lines are the block's in order
            <Text key={index}>
              {index > 0 ? "\n" : ""}
              {line.map((run, at) => (
                <Text
                  // biome-ignore lint/suspicious/noArrayIndexKey: the runs are the line's in order
                  key={at}
                  style={{
                    color: runColor(run.role),
                    fontStyle: run.italic ? "italic" : "normal",
                    fontWeight: run.bold ? "600" : "normal",
                  }}
                >
                  {run.text}
                </Text>
              ))}
            </Text>
          ))}
    </Text>
  );
}

const styles = StyleSheet.create({
  page: { padding: PADDING },
  code: { color: colors.text, fontFamily: "Menlo", fontSize: FONT, lineHeight: 18 },
});
