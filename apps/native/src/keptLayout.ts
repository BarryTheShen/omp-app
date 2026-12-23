/**
 * What the person has open around the chats on a wide window (`layout.ts`), kept on this device (`layout.json` in the
 * app's documents) and there again at the next start. The chat list is shown or hidden apart for a window from 1,000 pt
 * and for a narrower one, so turning the iPad gives each way its own.
 */
import { File, Paths } from "expo-file-system";
import { LIST_SHOWN_FROM, PANEL_WIDTH, panelWidthWithin } from "./layout";

export interface KeptLayout {
  /** The chat list, in a window from `LIST_SHOWN_FROM` on. */
  readonly listWide: boolean;
  /** The chat list, in a narrower window. */
  readonly listNarrow: boolean;
  readonly panel: boolean;
  /** Of the list and the panel, the one opened last. */
  readonly newest: "list" | "panel";
  readonly panelWidth: number;
}

export const FIRST_LAYOUT: KeptLayout = {
  listWide: true,
  listNarrow: false,
  panel: false,
  newest: "list",
  panelWidth: PANEL_WIDTH,
};

/** Whether the list is open in a window this wide. */
export const listOpen = (layout: KeptLayout, width: number): boolean =>
  width >= LIST_SHOWN_FROM ? layout.listWide : layout.listNarrow;

export const withList = (layout: KeptLayout, width: number, open: boolean): KeptLayout => ({
  ...layout,
  ...(width >= LIST_SHOWN_FROM ? { listWide: open } : { listNarrow: open }),
  newest: open ? "list" : layout.newest,
});

export const withPanel = (layout: KeptLayout, open: boolean): KeptLayout => ({
  ...layout,
  panel: open,
  newest: open ? "panel" : layout.newest,
});

const kept = () => new File(Paths.document, "layout.json");

export function keptLayout(): KeptLayout {
  try {
    const file = kept();
    if (!file.exists) return FIRST_LAYOUT;
    const value = JSON.parse(file.textSync()) as Partial<Record<keyof KeptLayout, unknown>>;
    const flag = (name: "listWide" | "listNarrow" | "panel") =>
      typeof value[name] === "boolean" ? value[name] : FIRST_LAYOUT[name];
    return {
      listWide: flag("listWide"),
      listNarrow: flag("listNarrow"),
      panel: flag("panel"),
      newest: value.newest === "panel" ? "panel" : "list",
      panelWidth:
        typeof value.panelWidth === "number" && Number.isFinite(value.panelWidth)
          ? panelWidthWithin(value.panelWidth)
          : PANEL_WIDTH,
    };
  } catch {
    return FIRST_LAYOUT;
  }
}

export function keepLayout(layout: KeptLayout): void {
  try {
    kept().write(JSON.stringify(layout));
  } catch {
    // Not kept: this run still has it.
  }
}
