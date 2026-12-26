import { useVirtualizer } from "@tanstack/react-virtual";
import { cn } from "cn";
import { ArrowDown, ArrowUp } from "lucide-react";
import { type ReactNode, useMemo, useRef, useState } from "react";
import { type CsvTable, numbersOf, readCsv, sortRows } from "./csv";

const ROW_PX = 28;
/** As much of a field as its cell holds: one field may be megabytes long. */
const CELL_LETTERS = 300;
const TIP_LETTERS = 2_000;
/** A column is as wide as the longest of its first fields, within these. */
const MEASURED_ROWS = 100;
const LETTER_PX = 7.5;
const MIN_COLUMN_PX = 64;
const MAX_COLUMN_PX = 320;

/** The line under a row; the cells have it, as the header stays where it is. */
const LINE = "border-b border-l1";

type Sort = { readonly column: number; readonly down: boolean } | null;

interface Column {
  readonly width: number;
  /** All its fields are numbers: they stand at the right, digit under digit. */
  readonly numbers: boolean;
}

function columnsOf(table: CsvTable): readonly Column[] {
  const sample = table.rows.slice(0, MEASURED_ROWS);
  return Array.from({ length: table.columns }, (_, column) => {
    // A letter of Chinese is as wide as two others.
    const widthOf = (field = "") =>
      field.slice(0, CELL_LETTERS).replace(/[\u2e80-\uffff]/g, "xx").length;
    const longest = Math.max(
      // Room for the arrow of a sorted column.
      widthOf(table.head[column]) + 2,
      ...sample.map((row) => widthOf(row[column])),
    );
    const numberIn = numbersOf(table, sample, column);
    const filled = sample.filter((row) => (row[column] ?? "").trim() !== "");
    return {
      width: Math.min(MAX_COLUMN_PX, Math.max(MIN_COLUMN_PX, longest * LETTER_PX + 24)),
      numbers: filled.length > 0 && filled.every((row) => numberIn(row) !== null),
    };
  });
}

/** A CSV or TSV file as a table: only the rows and columns in view are in the page. */
export function TableView({
  text,
  tabs,
  complete,
  name,
}: {
  readonly text: string;
  readonly tabs: boolean;
  /** The text is the whole file, not its first part. */
  readonly complete: boolean;
  readonly name: string;
}): ReactNode {
  const table = useMemo(() => readCsv(text, { tabs, partial: !complete }), [text, tabs, complete]);
  const columns = useMemo(() => columnsOf(table), [table]);
  const [sort, setSort] = useState<Sort>(null);
  const rows = useMemo(
    () => (sort === null ? table.rows : sortRows(table, sort.column, sort.down)),
    [table, sort],
  );
  const scroller = useRef<HTMLDivElement>(null);
  const down = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW_PX,
    overscan: 12,
  });
  const across = useVirtualizer({
    horizontal: true,
    count: columns.length,
    getScrollElement: () => scroller.current,
    estimateSize: (index) => columns[index]?.width ?? MIN_COLUMN_PX,
    overscan: 3,
  });

  if (table.columns === 0) return <p className="p-3 text-sm text-t3">This table is empty.</p>;

  /** From the file's order to smallest first, to largest first, and back. */
  const press = (column: number): void => {
    setSort((now) =>
      now?.column !== column ? { column, down: false } : now.down ? null : { column, down: true },
    );
    scroller.current?.scrollTo({ top: 0 });
  };
  const shownRows = down.getVirtualItems();
  const shownColumns = across.getVirtualItems();
  /** The room of the rows and columns that are not in the page. */
  const before = shownColumns[0]?.start ?? 0;
  const above = shownRows[0]?.start ?? 0;
  const below = down.getTotalSize() - (shownRows.at(-1)?.end ?? 0);

  return (
    <div className="flex h-full flex-col">
      <section
        ref={scroller}
        aria-label={`${name} as a table`}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the arrow keys scroll it
        tabIndex={0}
        className="min-h-0 flex-1 overflow-auto text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <table
          aria-rowcount={table.total + 1}
          aria-colcount={columns.length}
          className="min-w-full table-fixed border-separate border-spacing-0"
          style={{ width: across.getTotalSize() }}
        >
          <colgroup>
            {before > 0 && <col style={{ width: before }} />}
            {shownColumns.map(({ index, size }) => (
              <col key={index} style={{ width: size }} />
            ))}
            <col />
          </colgroup>
          <thead className="sticky top-0 z-10 bg-panel">
            <tr aria-rowindex={1} className="h-8 max-sm:h-11">
              {before > 0 && <td className={LINE} />}
              {shownColumns.map(({ index }) => {
                const sorted = sort?.column === index ? sort : null;
                const Arrow = sorted?.down === true ? ArrowDown : ArrowUp;
                return (
                  <th
                    key={index}
                    aria-colindex={index + 1}
                    aria-sort={sorted === null ? "none" : sorted.down ? "descending" : "ascending"}
                    className={cn("h-[inherit] p-0", LINE)}
                  >
                    <button
                      type="button"
                      title={table.head[index]?.slice(0, TIP_LETTERS)}
                      className={cn(
                        "flex size-full items-center gap-1 px-3 font-medium text-t2 outline-none hover:bg-l1 hover:text-t1 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                        columns[index]?.numbers === true && "justify-end",
                      )}
                      onClick={() => press(index)}
                    >
                      <span className="truncate">
                        {table.head[index]?.slice(0, CELL_LETTERS) || `Column ${index + 1}`}
                      </span>
                      {sorted !== null && <Arrow aria-hidden className="size-3 shrink-0" />}
                    </button>
                  </th>
                );
              })}
              <td className={LINE} />
            </tr>
          </thead>
          <tbody>
            {above > 0 && <tr aria-hidden style={{ height: above }} />}
            {shownRows.map(({ index: at }) => (
              <tr
                key={at}
                aria-rowindex={at + 2}
                className="hover:bg-l1"
                style={{ height: ROW_PX }}
              >
                {before > 0 && <td className={LINE} />}
                {shownColumns.map(({ index }) => {
                  const field = rows[at]?.[index] ?? "";
                  return (
                    <td
                      key={index}
                      aria-colindex={index + 1}
                      title={field.slice(0, TIP_LETTERS)}
                      className={cn(
                        "truncate px-3 py-0 text-t1",
                        LINE,
                        columns[index]?.numbers === true && "text-right tabular-nums",
                      )}
                    >
                      {field.slice(0, CELL_LETTERS)}
                    </td>
                  );
                })}
                <td className={LINE} />
              </tr>
            ))}
            {below > 0 && <tr aria-hidden style={{ height: below }} />}
          </tbody>
        </table>
      </section>
      {table.total > rows.length && (
        <p className="shrink-0 border-t border-l2 px-3 py-1.5 text-xs text-t3">
          {complete
            ? `The first ${rows.length.toLocaleString()} of ${table.total.toLocaleString()} rows.`
            : `The first ${rows.length.toLocaleString()} rows.`}
        </p>
      )}
    </div>
  );
}
