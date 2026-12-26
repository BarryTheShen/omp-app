import { describe, expect, test } from "vitest";
import { type CsvTable, numbersOf, readCsv, sortRows, TABLE_ROWS } from "./csv";

const read = (text: string, partial = false) => readCsv(text, { tabs: false, partial });
const column = (table: CsvTable, at: number, down = false) =>
  sortRows(table, at, down).map((row) => row[at]);

describe("a table written as text (CSV, TSV)", () => {
  test("quotes hold separators, line breaks and quotes; a byte-order mark and empty lines are no text", () => {
    const table = read(
      '\uFEFFname,said,n\r\n"Ann, B.","one\r\ntwo ""three""",1\r\n\r\n5" pipe,"",2\r\n',
    );
    expect(table.head).toEqual(["name", "said", "n"]);
    expect(table.rows).toEqual([
      ["Ann, B.", 'one\r\ntwo "three"', "1"],
      ['5" pipe', "", "2"],
    ]);
    expect(table.total).toBe(2);
  });

  test("the first row tells the separator, not counting what stands in quotes; TSV has tabs", () => {
    expect(read('"a,b,c,d";e;f\n1,5;2;3\n').rows).toEqual([["1,5", "2", "3"]]);
    expect(read("a\tb, c\td\n").head).toEqual(["a", "b, c", "d"]);
    expect(read("only\n1\n").rows).toEqual([["1"]]);
    expect(readCsv("a,b,c\td\n", { tabs: true, partial: false }).head).toEqual(["a,b,c", "d"]);
  });

  test("a row may be longer than the header; no text is no table", () => {
    expect(read("a,b\n1\n1,2,3\n").columns).toBe(3);
    expect(read("")).toMatchObject({ head: [], rows: [], total: 0, columns: 0 });
  });

  test("the first part of a file leaves its cut last row out; the whole file does not", () => {
    expect(read("a,b\n1,2\n3,4", true).total).toBe(1);
    expect(read('a,b\n1,2\n3,"4\n5', true).total).toBe(1);
    expect(read("a,b\n1,2\n3,4").total).toBe(2);
  });

  test("holds the first rows and counts the rest", () => {
    const table = read(`n\n${Array.from({ length: 12_345 }, (_, at) => at).join("\n")}`);
    expect([table.rows.length, table.total]).toEqual([TABLE_ROWS, 12_345]);
  });

  test("a field of 5 MB is one field, and a quote that never closes ends with the text", () => {
    const long = "x, \n".repeat(1_250_000);
    expect(read(`a,b\n"${long}",2\n`).rows).toEqual([[long, "2"]]);
    expect(read(`a,b\n1,"${long}`).rows[0]?.[1]).toHaveLength(long.length);
  });

  test("sorts numbers by size, words after them, empty fields last both ways", () => {
    const table = read('v\n10\n"1,234.5"\n9\nword\n-3\n2e2\n" "\n50%\nApple\n');
    const up = ["-3", "9", "10", "50%", "2e2", "1,234.5", "Apple", "word", " "];
    expect(column(table, 0)).toEqual(up);
    expect(column(table, 0, true)).toEqual([...up.slice(0, -1).reverse(), " "]);
  });

  test("a decimal comma is read where the separator leaves room for one", () => {
    const table = read("a;b\n1,5;1.5\n1.234,5;1.25\n0,25;1.234\n12;\n");
    expect(column(table, 0)).toEqual(["0,25", "1,5", "12", "1.234,5"]);
    expect(column(table, 1)).toEqual(["1.234", "1.25", "1.5", ""]);
    expect(numbersOf(table, table.rows, 0)(["1.234,5"])).toBe(1234.5);
    expect(numbersOf(table, table.rows, 0)(["2026-12-26"])).toBeNull();
  });
});
