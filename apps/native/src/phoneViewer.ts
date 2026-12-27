/**
 * What a file of a chat's folder shows as on the phone: as in the web app's Files panel (`viewer.ts`), but that iOS draws
 * some by itself (`previews.ts`), an SVG is a picture in a page of its own, as iOS draws none in an image, and JSON is
 * lines that fold.
 */
import type { AppClient } from "@omp-app/client";
import type { WorkspaceStatResult } from "@omp-app/contracts";
import { type JsonLine, jsonLines, jsonlLines } from "../../ui/src/panels/files/json";
import {
  choosePanelViewer,
  chooseViewer,
  type PanelChoice,
} from "../../ui/src/panels/files/viewer";
import { isDrawnByIos } from "./previews";

export type PhoneKind = PanelChoice["kind"] | "drawing" | "json";
export interface PhoneChoice extends Omit<PanelChoice, "kind"> {
  readonly kind: PhoneKind;
}

const JSON_NAME = /\.(?:json|jsonl|ndjson)$/i;

export function phoneViewer(
  client: Pick<AppClient, "hasCapability">,
  path: string,
  { mediaType, size }: Pick<WorkspaceStatResult, "mediaType" | "size">,
): PhoneChoice {
  const choice = choosePanelViewer(
    path,
    { mediaType, size },
    {
      pages: !isDrawnByIos(path) && client.hasCapability("host.file-pages"),
      archives: client.hasCapability("host.file-archives"),
    },
  );
  if (choice.kind === "image" && /^\s*image\/svg\+xml\b/i.test(mediaType)) {
    const text = chooseViewer("application/xml", size);
    return text.kind === "text" && !text.partial ? { ...text, kind: "drawing" } : text;
  }
  return choice.kind === "text" && JSON_NAME.test(path) ? { ...choice, kind: "json" } : choice;
}

/** The kinds of text with another view beside their source, by the word on the button that leads to it. */
export const OTHER_VIEWS: Partial<Record<PhoneKind, string>> = {
  markdown: "Rendered",
  html: "Rendered",
  table: "Table",
  notebook: "Notebook",
  json: "Folds",
  drawing: "Picture",
};

/** The kinds whose text is read. */
export const isText = (kind: PhoneKind): boolean => kind === "text" || kind in OTHER_VIEWS;

/** A longer text stays its source: laid out line by line, it would take more memory than the phone gives an app. */
const JSON_LETTERS = 5_000_000;

/** The lines of a JSON file, one value a line; null for a text that is none. */
export function jsonOf(path: string, text: string): readonly JsonLine[] | null {
  if (text.length > JSON_LETTERS) return null;
  return /\.json$/i.test(path) ? jsonLines(text) : jsonlLines(text);
}
