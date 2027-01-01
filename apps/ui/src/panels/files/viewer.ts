import { ARCHIVE_ENDINGS, PAGES_ENDINGS, SHEET_ENDINGS } from "@omp-app/contracts";

/**
 * Which viewer opens a file in the Files panel (#2782), from the media type the server names and the file's size. The
 * limits are the issue's: text editable up to 2 MiB, read-only to 20 MiB (the first 2 MiB, then Load all), past that
 * download only; images to 50 MiB; PDF, audio and video to 100 MiB; HTML to 5 MiB. A file of unknown type up to
 * 2 MiB is tried as text, and shown as text only when it is valid UTF-8.
 */
export type ViewerKind =
  | "text"
  | "markdown"
  | "html"
  | "image"
  | "pdf"
  | "audio"
  | "video"
  | "other";

export interface ViewerChoice {
  readonly kind: ViewerKind;
  /** Text that can be edited and saved. */
  readonly editable: boolean;
  /** Only the first `TEXT_EDIT_BYTES` are read at first; Load all reads the rest. */
  readonly partial: boolean;
  /** A file of unknown type, shown as text only if it decodes as UTF-8. */
  readonly sniff: boolean;
}

const MIB = 1024 * 1024;
export const TEXT_EDIT_BYTES = 2 * MIB;
export const TEXT_VIEW_BYTES = 20 * MIB;
export const IMAGE_BYTES = 50 * MIB;
export const MEDIA_BYTES = 100 * MIB;
export const HTML_BYTES = 5 * MIB;

const TEXT_APPLICATION_TYPES: ReadonlySet<string> = new Set([
  "application/json",
  "application/x-ndjson",
  "application/x-ipynb+json",
  "application/xml",
  "application/toml",
]);
const IMAGE_TYPES: ReadonlySet<string> = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
  "image/bmp",
  "image/x-icon",
  "image/svg+xml",
  "image/heic",
  "image/heif",
]);

const choice = (
  kind: ViewerKind,
  editable = false,
  partial = false,
  sniff = false,
): ViewerChoice => ({
  kind,
  editable,
  partial,
  sniff,
});
const OTHER = choice("other");

/** Text and its limits: editable, read-only from the start, or download only. */
function asText(kind: "text" | "markdown", size: number, sniff = false): ViewerChoice {
  if (size <= TEXT_EDIT_BYTES) return choice(kind, true, false, sniff);
  if (size <= TEXT_VIEW_BYTES && !sniff) return choice(kind, false, true);
  return OTHER;
}

export function chooseViewer(mediaType: string, size: number): ViewerChoice {
  const type = mediaType.split(";")[0]?.trim().toLowerCase() ?? "";
  if (type === "text/markdown") return asText("markdown", size);
  if (type === "text/html") return size <= HTML_BYTES ? choice("html", true) : OTHER;
  if (type.startsWith("text/") || TEXT_APPLICATION_TYPES.has(type)) return asText("text", size);
  if (IMAGE_TYPES.has(type)) return size <= IMAGE_BYTES ? choice("image") : OTHER;
  if (type === "application/pdf") return size <= MEDIA_BYTES ? choice("pdf") : OTHER;
  if (type.startsWith("audio/")) return size <= MEDIA_BYTES ? choice("audio") : OTHER;
  if (type.startsWith("video/")) return size <= MEDIA_BYTES ? choice("video") : OTHER;
  return asText("text", size, true);
}

/** The web panel's own kinds, beside those it shares with the phone (which shows such files with iOS's viewers). */
export interface PanelChoice extends Omit<ViewerChoice, "kind"> {
  /** `json`: a JSON text without line breaks, which is laid out to be read (`laidOut`). */
  readonly kind: ViewerKind | "pages" | "archive" | "table" | "notebook" | "json";
}

/** The end of a file's name, in small letters: `docx`; "" for none. */
const endingOf = (path: string): string => /\.([^./]+)$/.exec(path)?.[1]?.toLowerCase() ?? "";
const PAGES: readonly string[] = PAGES_ENDINGS;
const SHEETS: readonly string[] = SHEET_ENDINGS;
const TABLES: readonly string[] = ["csv", "tsv"];
export const isJson = (path: string): boolean => endingOf(path) === "json";
/** Whether a table's fields are apart by tabs, not commas. */
export const isTabbed = (path: string): boolean => endingOf(path) === "tsv";
/** Whether it is a workbook, whose pages are its sheets. */
export const isSheets = (path: string): boolean => SHEETS.includes(endingOf(path));

/** Which viewer the web panel opens a file in; `can`: what its server does for it. */
export function choosePanelViewer(
  path: string,
  { mediaType, size }: { readonly mediaType: string; readonly size: number },
  can: { readonly pages: boolean; readonly archives: boolean },
): PanelChoice {
  if (can.pages && PAGES.includes(endingOf(path))) return { ...OTHER, kind: "pages" };
  if (can.archives && ARCHIVE_ENDINGS.some((ending) => path.toLowerCase().endsWith(`.${ending}`)))
    return { ...OTHER, kind: "archive" };
  const choice = chooseViewer(mediaType, size);
  if (choice.kind === "text" && TABLES.includes(endingOf(path)))
    return { ...choice, kind: "table" };
  // A part of a notebook cannot be read: one longer than can be edited is read whole too.
  if (choice.kind === "text" && endingOf(path) === "ipynb")
    return { ...choice, kind: "notebook", partial: false };
  return choice;
}

/** Text from bytes when they are valid UTF-8; null when they are not (a binary file). `partial`: a letter may be cut. */
export function decodeText(bytes: Uint8Array, partial = false, encoding = "utf-8"): string | null {
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes, { stream: partial });
  } catch {
    return null;
  }
}

/**
 * A CSV's or TSV's text. Excel does not always write one in UTF-8: it is read as UTF-16 when it begins with that one's
 * mark, and as GB18030 (a Chinese Windows's) when all of it is valid there. `foreign` names the encoding then.
 */
export function decodeTable(
  bytes: Uint8Array,
  partial = false,
): { readonly text: string | null; readonly foreign: "UTF-16" | "GB18030" | null } {
  const [first, second] = bytes;
  if (first === 0xff && second === 0xfe)
    return { text: decodeText(bytes, partial, "utf-16le"), foreign: "UTF-16" };
  if (first === 0xfe && second === 0xff)
    return { text: decodeText(bytes, partial, "utf-16be"), foreign: "UTF-16" };
  const text = decodeText(bytes, partial);
  if (text !== null) return { text, foreign: null };
  return { text: decodeText(bytes, partial, "gb18030"), foreign: "GB18030" };
}
