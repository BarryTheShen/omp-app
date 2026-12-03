/**
 * What the right panel keeps on the phone: the module it was left on (it opens there again, in any chat and after a
 * relaunch; it opened on Progress every time, 2026-12-02), and the order of its tab bar as the person arranged it.
 */
import { File, Paths } from "expo-file-system";
import { type DetailsTab, isDetailsTab, normalizeOrder } from "./panelTabs";

const keptTab = () => new File(Paths.document, "details-tab.json");
const keptOrder = () => new File(Paths.document, "panel-tabs.json");

function read(file: File): unknown {
  try {
    return file.exists ? JSON.parse(file.textSync()) : null;
  } catch {
    return null;
  }
}

function write(file: File, value: unknown): void {
  try {
    file.write(JSON.stringify(value));
  } catch {
    // Not kept on the phone: this run still has it.
  }
}

/** Read once, then kept here: the panel asks on every render. Undefined until read. */
let current: DetailsTab | null | undefined;
let order: readonly DetailsTab[] | undefined;

/** The module the panel was left on, or null (none kept, or one this build does not have). */
export function lastDetailsTab(): DetailsTab | null {
  if (current === undefined) {
    const value = read(keptTab());
    current = isDetailsTab(value) ? value : null;
  }
  return current;
}

/** Keeps `tab` as the one the panel opens on next. */
export function rememberDetailsTab(tab: DetailsTab): void {
  if (current === tab) return;
  current = tab;
  write(keptTab(), tab);
}

/** The tab bar's order: the person's, made whole for this build. */
export function barOrder(): readonly DetailsTab[] {
  if (order === undefined) order = normalizeOrder(read(keptOrder()));
  return order;
}

export function keepBarOrder(next: readonly DetailsTab[]): void {
  order = next;
  write(keptOrder(), next);
}
