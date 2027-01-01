/**
 * A CSV or TSV file as a table, as the web app's Files panel shows it (`TableView.tsx`). A tap on a column's name puts the
 * rows in its order, smallest first, then largest first, then as they were; a tap on a row shows all it holds, one field
 * under the other. Only the rows and columns near the screen are drawn.
 */
import { FlashList, type FlashListRef } from "@shopify/flash-list";
import { memo, useDeferredValue, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import {
  CELL_LETTERS,
  type CsvColumn,
  columnsOf,
  readCsv,
  sortRows,
} from "../../ui/src/panels/files/csv";
import { Icon } from "./chrome";
import { FileFoot } from "./FileFoot";
import { Sheet, SheetHead } from "./Sheet";
import { colors } from "./theme";
import { useToTop } from "./toTop";

const ROW = 40;
/** The cells' type, a point larger than the web's, for whose the columns are measured; and the most it grows in a row. */
const TYPE = 13;
const WEB_TYPE = 12;
const TYPE_MOST = 1.6;
/** So much beside the screen is drawn too, and drawn anew once less than `NEAR` of it is left. */
const ASIDE = 500;
const NEAR = 150;

type Row = readonly string[];
/** The columns that are drawn: from the one to before the other. */
interface Span {
  readonly from: number;
  readonly to: number;
}

export function TablePane({
  text,
  tabs,
  complete,
  name,
}: {
  text: string;
  /** Its fields are apart by tabs. */
  tabs: boolean;
  /** The text is the whole file, not its first part. */
  complete: boolean;
  name: string;
}) {
  const table = useMemo(() => readCsv(text, { tabs, partial: !complete }), [text, tabs, complete]);
  const { fontScale } = useWindowDimensions();
  const larger = (TYPE / WEB_TYPE) * Math.min(fontScale, TYPE_MOST);
  const columns = useMemo(
    () => columnsOf(table).map((column) => ({ ...column, width: column.width * larger })),
    [table, larger],
  );
  /** Where each column begins, and where the last one ends. */
  const edges = useMemo(() => {
    const all = [0];
    for (const { width } of columns) all.push((all.at(-1) ?? 0) + width);
    return all;
  }, [columns]);
  const [sort, setSort] = useState<{ column: number; down: boolean } | null>(null);
  // The arrow answers the tap; the rows follow.
  const order = useDeferredValue(sort);
  const rows = useMemo(
    () => (order === null ? table.rows : sortRows(table, order.column, order.down)),
    [table, order],
  );
  const [room, setRoom] = useState<{ width: number; height: number } | null>(null);
  const atTop = useToTop();
  /** Where the table stood, sideways, as its columns were last chosen: a changed file has others there. */
  const [aside, setAside] = useState(0);
  const span = useMemo((): Span => {
    const from = edges.findIndex(
      (_, at) => (edges[at + 1] ?? Number.POSITIVE_INFINITY) > aside - ASIDE,
    );
    const to = edges.findIndex((edge) => edge >= aside + (room?.width ?? 0) + ASIDE);
    return { from, to: to === -1 ? columns.length : to };
  }, [edges, columns, aside, room]);
  const across = (x: number, wide: number): void => {
    const near =
      (span.from === 0 || (edges[span.from] ?? 0) < x - NEAR) &&
      (span.to >= columns.length || (edges[span.to] ?? 0) > x + wide + NEAR);
    if (!near) setAside(x);
  };
  const list = useRef<FlashListRef<Row>>(null);
  const [open, setOpen] = useState<Row | null>(null);

  if (table.columns === 0) return <Text style={styles.said}>This table is empty.</Text>;

  const press = (column: number): void => {
    setSort((now) =>
      now?.column !== column ? { column, down: false } : now.down ? null : { column, down: true },
    );
    list.current?.scrollToOffset({ offset: 0, animated: false });
  };
  const wide = edges.at(-1) ?? 0;
  const width = Math.max(wide, room?.width ?? 0);
  const headOf = (column: number): string => table.head[column] || `Column ${column + 1}`;
  return (
    <View style={styles.fill}>
      <ScrollView
        horizontal
        accessibilityLabel={`${name} as a table`}
        automaticallyAdjustsScrollIndicatorInsets={false}
        directionalLockEnabled
        // One that is all in view leaves a swipe to the page, which goes back with it.
        scrollEnabled={room !== null && wide > room.width}
        scrollEventThrottle={32}
        onLayout={({ nativeEvent }) => setRoom(nativeEvent.layout)}
        onScroll={({ nativeEvent }) =>
          across(nativeEvent.contentOffset.x, nativeEvent.layoutMeasurement.width)
        }
      >
        {room === null ? null : (
          <View style={{ width, height: room.height }}>
            <View style={[styles.row, styles.head, { paddingLeft: edges[span.from] }]}>
              {columns.slice(span.from, span.to).map((column, at) => {
                const index = span.from + at;
                const sorted = sort?.column === index ? sort : null;
                return (
                  <Pressable
                    key={index}
                    accessibilityRole="button"
                    accessibilityLabel={`Sort by ${headOf(index).slice(0, CELL_LETTERS)}`}
                    accessibilityValue={
                      sorted === null
                        ? {}
                        : { text: sorted.down ? "largest first" : "smallest first" }
                    }
                    onPress={() => press(index)}
                    style={({ pressed }) => [
                      styles.name,
                      { width: column.width },
                      column.numbers && styles.right,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text
                      style={styles.nameText}
                      numberOfLines={1}
                      maxFontSizeMultiplier={TYPE_MOST}
                    >
                      {headOf(index).slice(0, CELL_LETTERS)}
                    </Text>
                    {sorted === null ? null : (
                      <Icon
                        name={sorted.down ? "arrow.down" : "arrow.up"}
                        size={10}
                        color={colors.muted}
                      />
                    )}
                  </Pressable>
                );
              })}
            </View>
            <View style={styles.fill}>
              <FlashList
                ref={list}
                data={rows}
                extraData={span}
                automaticallyAdjustsScrollIndicatorInsets={false}
                scrollsToTop={atTop}
                keyExtractor={(_, at) => String(at)}
                renderItem={({ item }) => (
                  <TableRow
                    row={item}
                    columns={columns}
                    from={span.from}
                    to={span.to}
                    before={edges[span.from] ?? 0}
                    onOpen={setOpen}
                  />
                )}
              />
            </View>
          </View>
        )}
      </ScrollView>
      {table.total > rows.length ? (
        <FileFoot>
          {complete
            ? `Showing the first ${rows.length.toLocaleString()} of ${table.total.toLocaleString()} rows.`
            : `Showing the first ${rows.length.toLocaleString()} rows.`}
        </FileFoot>
      ) : null}
      <Sheet visible={open !== null} onClose={() => setOpen(null)}>
        <SheetHead title="Row" right={{ label: "Done", onPress: () => setOpen(null) }} />
        <ScrollView contentContainerStyle={styles.fields}>
          {(open ?? []).map((field, column) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a row's fields never move
            <View key={column}>
              <Text style={styles.fieldName}>{headOf(column)}</Text>
              <Text style={styles.field} selectable>
                {field === "" ? "–" : field}
              </Text>
            </View>
          ))}
        </ScrollView>
      </Sheet>
    </View>
  );
}

const TableRow = memo(function TableRow({
  row,
  columns,
  from,
  to,
  before,
  onOpen,
}: {
  row: Row;
  columns: readonly CsvColumn[];
  from: number;
  to: number;
  /** The room of the columns that are not drawn. */
  before: number;
  onOpen: (row: Row) => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => onOpen(row)}
      style={({ pressed }) => [styles.row, { paddingLeft: before }, pressed && styles.pressed]}
    >
      {columns.slice(from, to).map((column, at) => (
        <Text
          // biome-ignore lint/suspicious/noArrayIndexKey: a row's fields never move
          key={from + at}
          numberOfLines={1}
          maxFontSizeMultiplier={TYPE_MOST}
          style={[styles.cell, { width: column.width }, column.numbers && styles.number]}
        >
          {(row[from + at] ?? "").slice(0, CELL_LETTERS)}
        </Text>
      ))}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  fill: { flex: 1 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    height: ROW,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  head: { backgroundColor: colors.surface },
  name: { flexDirection: "row", alignItems: "center", gap: 4, height: ROW, paddingHorizontal: 12 },
  nameText: { color: colors.text, fontSize: TYPE, fontWeight: "600", flexShrink: 1 },
  right: { justifyContent: "flex-end" },
  pressed: { opacity: 0.6 },
  cell: { color: colors.text, fontSize: TYPE, paddingHorizontal: 12 },
  number: { textAlign: "right", fontVariant: ["tabular-nums"] },
  said: { color: colors.muted, fontSize: 14, padding: 12 },
  fields: { padding: 16, gap: 14 },
  fieldName: { color: colors.muted, fontSize: 13, paddingBottom: 2 },
  field: { color: colors.text, fontSize: 15 },
});
