/** How many rows a table shows, and holds: the rest is only counted. */
export declare const TABLE_ROWS = 5000;
declare const SEPARATORS: readonly [",", ";", "\t"];
type Separator = (typeof SEPARATORS)[number];
export interface CsvTable {
    readonly head: readonly string[];
    /** The first `TABLE_ROWS` rows under the header. */
    readonly rows: readonly (readonly string[])[];
    /** How many rows there are under the header. */
    readonly total: number;
    /** Of the longest row shown: a row may have more fields than the header, or fewer. */
    readonly columns: number;
    readonly separator: Separator;
}
/**
 * Reads a table written as text. `tabs`: its fields are apart by tabs, whatever its first row looks like (TSV).
 * `partial`: the text is a file's first part, whose last row may be cut and is left out.
 */
export declare function readCsv(text: string, { tabs, partial }: {
    readonly tabs: boolean;
    readonly partial: boolean;
}): CsvTable;
/** Reads the numbers of one column. Where `;` stands between fields, a comma may stand before the decimals. */
export declare function numbersOf({ separator }: CsvTable, rows: CsvTable["rows"], column: number): (row: readonly string[]) => number | null;
/** The rows in the order of one column: numbers by their size, then words, and empty fields always last. */
export declare function sortRows(table: CsvTable, column: number, down: boolean): CsvTable["rows"];
export {};
