/**
 * A Jupyter notebook as the web app's Files panel shows it (`NotebookView.tsx`): its text, its code and what the code gave
 * when it ran last. Nothing of it runs here: the HTML of an output is in a frame without programs.
 */
import { FlashList, useLayoutState, useRecyclingState } from "@shopify/flash-list";
import { useMemo } from "react";
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { OUTPUT_LETTERS, outputPage, readNotebook } from "../../ui/src/panels/files/notebook";
import { FigureView, RowKeyContext } from "./FigureView";
import { type NotebookPart, notebookParts, pngSize } from "./notebookParts";
import { useRowsWidth } from "./panePlace";
import { Md } from "./Rows";
import { textBlocks } from "./syntax";
import { colors, translucent } from "./theme";
import { useToTop } from "./toTop";

const SIDE = 16;
/** So many lines of an output show at first. */
const FIRST_LINES = 40;

export function NotebookPane({ text }: { text: string }) {
  const parts = useMemo(() => {
    const notebook = readNotebook(text);
    return notebook === null ? null : notebookParts(notebook);
  }, [text]);
  const atTop = useToTop();
  if (parts === null)
    return (
      <Text style={styles.said}>
        This is not a notebook the app can read. Source shows what is in the file.
      </Text>
    );
  if (parts.length === 0) return <Text style={styles.said}>This notebook is empty.</Text>;
  return (
    <FlashList
      data={parts}
      automaticallyAdjustsScrollIndicatorInsets={false}
      scrollsToTop={atTop}
      contentContainerStyle={styles.page}
      keyExtractor={(_, at) => String(at)}
      getItemType={({ kind }) => kind}
      renderItem={({ item, index }) => (
        <RowKeyContext.Provider value={String(index)}>
          <View style={styles.part}>
            <Part part={item} />
          </View>
        </RowKeyContext.Provider>
      )}
    />
  );
}

function Part({ part }: { part: NotebookPart }) {
  switch (part.kind) {
    case "code":
      return (
        <>
          <Text style={styles.run}>[{part.run ?? " "}]</Text>
          <Md text={part.text} />
        </>
      );
    case "markdown":
      return <Md text={part.text} />;
    case "html":
      return <Html html={part.text} />;
    case "picture":
      // iOS draws no SVG in an image. Charts are drawn for white paper, and often leave it to the page.
      return part.address.startsWith("data:image/svg+xml") ? (
        <Html
          html={`<img alt="" style="display:block;max-width:100%;background:#fff" src="${part.address}">`}
        />
      ) : (
        <Picture address={part.address} alt={part.alt} />
      );
    case "program":
      return (
        <Text style={styles.note}>
          This output is made by a program, and nothing of a notebook runs here.
        </Text>
      );
    default:
      return <Output text={part.text} failed={part.kind === "error"} />;
  }
}

function Html({ html }: { html: string }) {
  const part = useMemo(
    () =>
      ({
        kind: "figure",
        fence: { kind: "widget", body: outputPage(html), start: 0, end: 0, closed: true },
      }) as const,
    [html],
  );
  return <FigureView part={part} streaming={false} />;
}

function Picture({ address, alt }: { address: string; alt: string }) {
  const most = useRowsWidth() - 2 * SIDE;
  const known = useMemo(() => pngSize(address), [address]);
  const [read, setRead] = useLayoutState<{ width: number; height: number } | null>(null);
  const size = known ?? read ?? { width: most, height: 200 };
  const width = Math.min(most, size.width);
  return (
    <Image
      source={{ uri: address }}
      accessibilityLabel={alt}
      resizeMode="contain"
      style={[styles.picture, { width, height: (width * size.height) / size.width }]}
      onLoad={({ nativeEvent }) => {
        if (known === null) setRead(nativeEvent.source);
      }}
    />
  );
}

function Output({ text, failed }: { text: string; failed: boolean }) {
  const [all, setAll] = useRecyclingState(false, [text]);
  const { shown, rest } = useMemo(() => {
    const cut = text.length - OUTPUT_LETTERS;
    const whole = text.slice(0, OUTPUT_LETTERS).trimEnd();
    const lines = whole.split("\n");
    const rest = lines.length - FIRST_LINES;
    if (!all && rest > 0) return { shown: lines.slice(0, FIRST_LINES).join("\n"), rest };
    return {
      shown: cut > 0 ? `${whole}\n… ${cut.toLocaleString()} more letters` : whole,
      rest: 0,
    };
  }, [text, all]);
  return (
    <View style={[styles.output, failed && styles.failed]}>
      <ScrollView horizontal automaticallyAdjustsScrollIndicatorInsets={false}>
        <View>
          {textBlocks(shown).map((block, at) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a text's blocks never move
            <Text key={at} selectable style={[styles.outputText, failed && styles.failedText]}>
              {block}
            </Text>
          ))}
        </View>
      </ScrollView>
      {rest > 0 ? (
        <Pressable
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => setAll(true)}
          style={({ pressed }) => [styles.more, pressed && styles.pressed]}
        >
          <Text style={styles.moreText}>
            Show {rest.toLocaleString()} more {rest === 1 ? "line" : "lines"}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: SIDE, paddingVertical: 8 },
  part: { paddingVertical: 6 },
  said: { color: colors.muted, fontSize: 14, padding: 12 },
  run: { color: colors.muted, fontFamily: "Menlo", fontSize: 11, paddingBottom: 2 },
  note: { color: colors.muted, fontSize: 13 },
  picture: { backgroundColor: "#ffffff", borderRadius: 6 },
  output: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 6 },
  failed: { backgroundColor: translucent(colors.danger, 0.1) },
  outputText: { color: colors.muted, fontFamily: "Menlo", fontSize: 11.5, lineHeight: 16 },
  failedText: { color: colors.danger },
  more: { minHeight: 36, justifyContent: "center" },
  moreText: { color: colors.accent, fontSize: 14 },
  pressed: { opacity: 0.6 },
});
