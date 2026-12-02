/**
 * The details panel's tab it was left on, kept on the phone: the panel opens there again, in any chat and after a
 * relaunch (it opened on Progress every time, 2026-12-02).
 */
import { File, Paths } from "expo-file-system";
import { type DetailsTab, isDetailsTab } from "./DetailsPanel";

const kept = () => new File(Paths.document, "details-tab.json");

/** Read once, then kept here: the panel asks on every render. Undefined until read. */
let current: DetailsTab | null | undefined;

/** The tab the panel was left on, or null (none kept, or a tab this build does not have). */
export function lastDetailsTab(): DetailsTab | null {
  if (current !== undefined) return current;
  try {
    const file = kept();
    const value: unknown = file.exists ? JSON.parse(file.textSync()) : null;
    current = isDetailsTab(value) ? value : null;
  } catch {
    current = null;
  }
  return current;
}

/** Keeps `tab` as the one the panel opens on next. */
export function rememberDetailsTab(tab: DetailsTab): void {
  if (current === tab) return;
  current = tab;
  try {
    kept().write(JSON.stringify(tab));
  } catch {
    // Not kept on the phone: this run still opens there.
  }
}
