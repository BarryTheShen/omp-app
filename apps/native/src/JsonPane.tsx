/**
 * A JSON file as lines whose objects and lists fold with a tap (`json.ts`): a long file opens on what its outermost one
 * holds. A long value is cut, and a tap shows all of it.
 */
import { FlashList } from "@shopify/flash-list";
import { useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { foldedAtFirst, type JsonLine, jsonRows } from "../../ui/src/panels/files/json";
import { CodeView, runColor } from "./CodeView";
import { Icon } from "./chrome";
import { Sheet, SheetHead } from "./Sheet";
import { colors } from "./theme";
import { useToTop } from "./toTop";

/** As much of a value as its line holds. */
const VALUE_LETTERS = 300;

export function JsonPane({ lines, name }: { lines: readonly JsonLine[]; name: string }) {
  const [folded, setFolded] = useState(() => foldedAtFirst(lines));
  const rows = useMemo(() => jsonRows(lines, folded), [lines, folded]);
  const [open, setOpen] = useState<JsonLine | null>(null);
  const atTop = useToTop();
  const toggle = (at: number): void => {
    const next = new Set(folded);
    if (!next.delete(at)) next.add(at);
    setFolded(next);
  };
  return (
    <View style={styles.fill} accessibilityLabel={`${name}, collapsible`}>
      <FlashList
        data={rows}
        extraData={folded}
        automaticallyAdjustsScrollIndicatorInsets={false}
        scrollsToTop={atTop}
        contentContainerStyle={styles.page}
        keyExtractor={String}
        getItemType={(at) => (lines[at]?.ends === null ? "value" : "opens")}
        renderItem={({ item: at }) => {
          const line = lines[at];
          if (line === undefined) return null;
          const end = folded.has(at) ? (lines[line.ends ?? at] ?? null) : null;
          return (
            <Line line={line} end={end} onToggle={() => toggle(at)} onOpen={() => setOpen(line)} />
          );
        }}
      />
      <Sheet visible={open !== null} onClose={() => setOpen(null)}>
        <SheetHead
          title={open?.name == null ? "Value" : plain(open.name)}
          right={{ label: "Done", onPress: () => setOpen(null) }}
        />
        {open === null ? null : <CodeView text={plain(open.value)} wrap name="" />}
      </Sheet>
    </View>
  );
}

/** A text as it reads, without its quotes and with its lines; any other value as it is written. */
function plain(value: string): string {
  if (!value.startsWith('"')) return value;
  try {
    return String(JSON.parse(value));
  } catch {
    return value;
  }
}

function Line({
  line,
  end,
  onToggle,
  onOpen,
}: {
  line: JsonLine;
  /** Of a folded one: where it ends. */
  end: JsonLine | null;
  onToggle: () => void;
  onOpen: () => void;
}) {
  const { depth, name, value, ends, holds } = line;
  const opens = ends !== null;
  const long = value.length > VALUE_LETTERS;
  const noun = value === "{" ? "key" : "item";
  const text = (
    <Text style={styles.code} selectable={!opens && !long}>
      {name === null ? null : (
        <>
          <Text style={{ color: runColor("property") }}>{name.slice(0, VALUE_LETTERS)}</Text>:{" "}
        </>
      )}
      <Text style={{ color: runColor(roleOf(value)) }}>{value.slice(0, VALUE_LETTERS)}</Text>
      {long ? (
        <Text style={styles.more}>
          … {(value.length - VALUE_LETTERS).toLocaleString()} more characters
        </Text>
      ) : null}
      {end === null ? null : (
        <>
          <Text style={styles.more}>
            {" "}
            {holds.toLocaleString()} {holds === 1 ? noun : `${noun}s`}{" "}
          </Text>
          {end.value}
        </>
      )}
      {(end ?? line).comma ? "," : ""}
    </Text>
  );
  const indent = { paddingLeft: Math.min(depth, 12) * 14 };
  if (!opens && !long)
    return (
      <View style={[styles.row, indent]}>
        <View style={styles.arrow} />
        {text}
      </View>
    );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={opens ? { expanded: end === null } : {}}
      onPress={opens ? onToggle : onOpen}
      hitSlop={{ top: 4, bottom: 4 }}
      style={({ pressed }) => [styles.row, indent, pressed && styles.pressed]}
    >
      <View style={styles.arrow}>
        {opens ? (
          <Icon
            name={end === null ? "chevron.down" : "chevron.right"}
            size={10}
            color={colors.muted}
          />
        ) : null}
      </View>
      {text}
    </Pressable>
  );
}

const roleOf = (value: string) =>
  value.startsWith('"')
    ? "string"
    : /^(?:[-\d]|(?:true|false|null)$)/.test(value)
      ? "number"
      : null;

const styles = StyleSheet.create({
  fill: { flex: 1 },
  page: { paddingVertical: 8, paddingRight: 12, paddingLeft: 4 },
  // Every line as high as the next, whether it opens or not.
  row: { flexDirection: "row", alignItems: "center", minHeight: 26 },
  pressed: { opacity: 0.6 },
  arrow: { width: 22, alignItems: "center" },
  code: {
    flex: 1,
    color: colors.text,
    fontFamily: "Menlo",
    fontSize: 12.5,
    lineHeight: 20,
  },
  more: { color: colors.muted },
});
