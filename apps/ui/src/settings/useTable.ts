import type { ConfigWriteValue } from "@omp-app/contracts";
import { useState } from "react";
import { newRow, rowsOf, type Table, type TableRow, tableValue } from "./tables";

export interface TableDraft {
  readonly rows: readonly TableRow[];
  /** Whether the rows were touched since they were saved: Save and Cancel are there then. */
  readonly changed: boolean;
  /** What keeps the rows from being saved. */
  readonly wrong: string | null;
  readonly set: (at: number, part: Partial<TableRow>) => void;
  readonly remove: (at: number) => void;
  readonly add: () => void;
  readonly save: () => void;
  readonly cancel: () => void;
}

/** A table setting as it is edited, on the web and on the phone: its rows are typed one by one and saved together. */
export function useTable(
  table: Table,
  value: unknown,
  write: (value: ConfigWriteValue) => Promise<boolean> | undefined,
): TableDraft {
  const [typed, setTyped] = useState<readonly TableRow[] | null>(null);
  const [wrong, setWrong] = useState<string | null>(null);
  const rows = typed ?? rowsOf(table, value) ?? [];
  const change = (next: readonly TableRow[] | null): void => {
    setTyped(next);
    setWrong(null);
  };
  return {
    rows,
    changed: typed !== null,
    wrong,
    set: (at, part) => change(rows.map((row, index) => (index === at ? { ...row, ...part } : row))),
    remove: (at) => change(rows.filter((_, index) => index !== at)),
    add: () => change([...rows, newRow(table)]),
    save: () => {
      const next = tableValue(table, rows);
      if ("wrong" in next) return setWrong(next.wrong);
      // Not saved, they stay as typed, with Save beside them.
      void Promise.resolve(write({ secret: false, value: next.value })).then((saved) => {
        if (saved !== false) setTyped((now) => (now === rows ? null : now));
      });
    },
    cancel: () => change(null),
  };
}
