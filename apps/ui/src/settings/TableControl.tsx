import type { ConfigWriteValue } from "@omp-app/contracts";
import { Plus, X } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { revertOnEscape } from "./revertOnEscape";
import type { Table, TableRow } from "./tables";
import { type TableDraft, useTable } from "./useTable";

/**
 * A setting that is a table (`tables.ts`), a row each: its name, its value and a cross that takes it out. In a narrow
 * page a row is a box, its value under its name.
 */
export function TableControl({
  label,
  table,
  value,
  disabled,
  write,
}: {
  readonly label: string;
  readonly table: Table;
  readonly value: unknown;
  readonly disabled: boolean;
  readonly write: (value: ConfigWriteValue) => Promise<boolean>;
}): ReactNode {
  const draft = useTable(table, value, write);
  const { rows, changed, wrong } = draft;
  return (
    <fieldset
      aria-label={label}
      data-tour="setting-rows"
      className="flex min-w-0 flex-col gap-2"
      disabled={disabled}
      onKeyDown={(event) => revertOnEscape(event, changed, draft.cancel)}
    >
      {rows.length > 0 && (
        <div className="hidden grid-cols-[minmax(0,2fr)_minmax(0,3fr)_1.75rem] gap-2 text-xs text-t3 @lg:grid">
          <span>{table.name}</span>
          <span>{table.says}</span>
        </div>
      )}
      {rows.map((row, at) => (
        <div
          // biome-ignore lint/suspicious/noArrayIndexKey: a row has no name of its own until one is typed
          key={at}
          className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2 rounded-lg border border-l1 p-2 @lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)_1.75rem] @lg:rounded-none @lg:border-0 @lg:p-0"
        >
          <Input
            aria-label={`${table.name}, row ${at + 1}`}
            value={row.name}
            placeholder={`${table.name}, e.g. ${table.nameLike}`}
            spellCheck={false}
            autoCapitalize="none"
            className="h-7 font-mono text-xs dark:bg-transparent"
            onChange={(event) => draft.set(at, { name: event.target.value })}
          />
          <div className="col-span-2 @lg:col-span-1 @lg:col-start-2 @lg:row-start-1">
            <RowValue table={table} row={row} at={at} draft={draft} disabled={disabled} />
          </div>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label={`Take ${row.name.trim() === "" ? `row ${at + 1}` : row.name} out`}
            className="col-start-2 row-start-1 mt-0.5 text-t3 @lg:col-start-3"
            onClick={() => draft.remove(at)}
          >
            <X />
          </Button>
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="xs" variant="outline" onClick={draft.add}>
          <Plus />
          Add
        </Button>
        {changed && (
          <>
            <Button type="button" size="xs" onClick={draft.save}>
              Save
            </Button>
            <Button type="button" size="xs" variant="ghost" onClick={draft.cancel}>
              Cancel
            </Button>
          </>
        )}
      </div>
      {wrong !== null && (
        <p role="alert" className="text-xs text-bad-ink">
          {wrong}
        </p>
      )}
    </fieldset>
  );
}

function RowValue({
  table,
  row,
  at,
  draft,
  disabled,
}: {
  readonly table: Table;
  readonly row: TableRow;
  readonly at: number;
  readonly draft: TableDraft;
  readonly disabled: boolean;
}): ReactNode {
  const label = `${table.says}, row ${at + 1}`;
  const { choices } = table;
  if (choices !== undefined)
    return (
      <Select
        items={choices}
        value={row.text}
        disabled={disabled}
        onValueChange={(next) => {
          if (typeof next === "string") draft.set(at, { text: next });
        }}
      >
        <SelectTrigger
          aria-label={label}
          size="sm"
          className="w-full justify-between dark:bg-transparent"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {choices.map((choice) => (
            <SelectItem key={choice.value} value={choice.value}>
              {choice.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  if (table.takes === "lines")
    return (
      <Textarea
        aria-label={label}
        value={row.text}
        placeholder={table.like}
        spellCheck={false}
        autoCapitalize="none"
        rows={Math.min(8, Math.max(1, row.text.split("\n").length))}
        className="min-h-11 py-2.5 font-mono text-xs dark:bg-transparent @lg:min-h-7 @lg:py-1"
        onChange={(event) => draft.set(at, { text: event.target.value })}
      />
    );
  return (
    <Input
      aria-label={label}
      value={row.text}
      placeholder={table.like}
      inputMode={table.takes === "number" ? "numeric" : "text"}
      spellCheck={false}
      autoCapitalize="none"
      className="h-7 font-mono text-xs dark:bg-transparent"
      onChange={(event) => draft.set(at, { text: event.target.value })}
    />
  );
}
