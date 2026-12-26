import { describe, expect, test } from "vitest";
import {
  choosePanelViewer,
  chooseViewer,
  decodeTable,
  decodeText,
  HTML_BYTES,
  IMAGE_BYTES,
  MEDIA_BYTES,
  TEXT_EDIT_BYTES,
  TEXT_VIEW_BYTES,
} from "./viewer";

/** An older server. */
const NONE = { pages: false, archives: false };

describe("the Files panel's viewer for each type and size (#2782)", () => {
  test("text is editable up to 2 MiB, read-only in part up to 20 MiB, then download only", () => {
    expect(chooseViewer("text/x-python", TEXT_EDIT_BYTES)).toMatchObject({
      kind: "text",
      editable: true,
    });
    expect(chooseViewer("text/x-python", TEXT_EDIT_BYTES + 1)).toMatchObject({
      kind: "text",
      editable: false,
      partial: true,
    });
    expect(chooseViewer("application/json", TEXT_VIEW_BYTES + 1).kind).toBe("other");
  });

  test("Markdown, HTML, images, PDF, audio and video each get their viewer within their limits", () => {
    expect(chooseViewer("text/markdown", 10).kind).toBe("markdown");
    expect(chooseViewer("text/html", HTML_BYTES).kind).toBe("html");
    expect(chooseViewer("text/html", HTML_BYTES + 1).kind).toBe("other");
    expect(chooseViewer("image/svg+xml", 10).kind).toBe("image");
    expect(chooseViewer("image/png", IMAGE_BYTES + 1).kind).toBe("other");
    expect(chooseViewer("application/pdf", MEDIA_BYTES).kind).toBe("pdf");
    expect(chooseViewer("audio/mpeg", 10).kind).toBe("audio");
    expect(chooseViewer("video/mp4", MEDIA_BYTES + 1).kind).toBe("other");
  });

  test("an unknown type is tried as text up to 2 MiB, and shown as text only when it is UTF-8", () => {
    expect(chooseViewer("application/octet-stream", 100)).toMatchObject({
      kind: "text",
      sniff: true,
    });
    expect(chooseViewer("application/octet-stream", TEXT_EDIT_BYTES + 1).kind).toBe("other");
    expect(decodeText(new TextEncoder().encode("Makefile: all\n"))).toBe("Makefile: all\n");
    expect(decodeText(new Uint8Array([0xff, 0xfe, 0x00, 0xc3]))).toBeNull();
  });

  test("a Word, PowerPoint, Excel or TIFF file is pages in the panel, when its server makes them", () => {
    const file = { mediaType: "application/octet-stream", size: 60 * 1024 * 1024 };
    const pages = { pages: true, archives: false };
    for (const name of [
      "a.doc",
      "a.b.DOCX",
      "docs/a.odt",
      "a.rtf",
      "a.ppt",
      "a.xlsm",
      "a.ods",
      "a.TIF",
      "a.tiff",
    ])
      expect(choosePanelViewer(name, file, pages).kind).toBe("pages");
    expect(choosePanelViewer("a.docx", file, NONE).kind).toBe("other");
    for (const name of ["docx", "docx/a", "a.docx.txt"])
      expect(choosePanelViewer(name, file, pages).kind).toBe("other");
  });

  test("a CSV or TSV file is a table, edited and shown in part as any text is", () => {
    const file = { mediaType: "text/csv", size: 100 };
    expect(choosePanelViewer("a.csv", file, NONE)).toMatchObject({ kind: "table", editable: true });
    expect(choosePanelViewer("a.TSV", { ...file, size: 5 * 1024 * 1024 }, NONE)).toMatchObject({
      kind: "table",
      editable: false,
      partial: true,
    });
    expect(choosePanelViewer("a.csv", { ...file, size: 50 * 1024 * 1024 }, NONE).kind).toBe(
      "other",
    );
    expect(choosePanelViewer("a.txt", file, NONE).kind).toBe("text");
  });

  test("a notebook is read whole, also one too long to edit", () => {
    const file = { mediaType: "application/x-ipynb+json", size: 100 };
    expect(choosePanelViewer("a.ipynb", file, NONE)).toMatchObject({
      kind: "notebook",
      editable: true,
    });
    expect(choosePanelViewer("a.ipynb", { ...file, size: 5 * 1024 * 1024 }, NONE)).toMatchObject({
      kind: "notebook",
      editable: false,
      partial: false,
    });
  });

  test("a ZIP, TAR or TAR.GZ of any size is listed, when its server reads them", () => {
    const file = { mediaType: "application/octet-stream", size: 5_000_000_000 };
    const can = { pages: false, archives: true };
    for (const name of ["a.zip", "a.TAR", "a.b.tar.gz", "docs/a.tgz"])
      expect(choosePanelViewer(name, file, can).kind).toBe("archive");
    for (const name of ["a.gz", "zip", "a.zip.txt"])
      expect(choosePanelViewer(name, file, can).kind).toBe("other");
    expect(choosePanelViewer("a.zip", file, NONE).kind).toBe("other");
  });

  // iOS shows these itself there (`apps/native/src/previews.ts`): what is new in the panel must not reach the phone.
  test("the phone's choice goes by the type alone, and names none of the panel's own kinds", () => {
    const unknown = { kind: "text", editable: true, partial: false, sniff: true };
    expect(chooseViewer("application/octet-stream", 100)).toEqual(unknown);
    expect(
      chooseViewer("application/vnd.openxmlformats-officedocument.wordprocessingml.document", 100),
    ).toEqual(unknown);
    const text = { ...unknown, sniff: false };
    for (const type of ["text/csv", "text/tab-separated-values", "application/x-ipynb+json"])
      expect(chooseViewer(type, 100)).toEqual(text);
  });

  test("the first part of a text may end inside a letter", () => {
    const bytes = new TextEncoder().encode("数据");
    expect(decodeText(bytes.subarray(0, 4), true)).toBe("数");
    expect(decodeText(bytes.subarray(0, 4))).toBeNull();
  });

  test("a table that is not UTF-8 is read as UTF-16 by its mark, or as GB18030 when all of it is that", () => {
    const utf16 = [0xff, 0xfe, 0x70, 0x65, 0x2c, 0x00];
    expect(decodeTable(new Uint8Array(utf16))).toEqual({ text: "数,", foreign: "UTF-16" });
    const swapped = new Uint8Array([0xfe, 0xff, 0x65, 0x70, 0x00, 0x2c]);
    expect(decodeTable(swapped)).toEqual({ text: "数,", foreign: "UTF-16" });
    // "上海,": two bytes a letter, the second cut where a part of the file ends.
    const gb = new Uint8Array([0xc9, 0xcf, 0xba, 0xa3, 0x2c]);
    expect(decodeTable(gb)).toEqual({ text: "上海,", foreign: "GB18030" });
    expect(decodeTable(gb.subarray(0, 3), true).text).toBe("上");
    expect(decodeTable(gb.subarray(0, 3)).text).toBeNull();
    // "é," as Western Europe's Windows writes it.
    expect(decodeTable(new Uint8Array([0xe9, 0x2c])).text).toBeNull();
    const utf8 = new TextEncoder().encode("上海,");
    expect(decodeTable(utf8)).toEqual({ text: "上海,", foreign: null });
  });
});
