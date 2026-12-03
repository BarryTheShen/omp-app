/**
 * The right panel's modules and the order of its tab bar: the first `BAR_SLOTS` sit in the bar at the panel's foot, the
 * rest under More. The person's order is kept on the phone (`detailsTab.ts`); a module a newer build adds goes last, one
 * an older order names that this build lacks is dropped.
 */
import type { SymbolViewProps } from "expo-symbols";

/** An SF Symbol's name, as `chrome.tsx`'s `Icon` takes it (that file draws, so tests do not load it). */
type IconName = SymbolViewProps["name"];

export type DetailsTab =
  | "usage"
  | "agents"
  | "progress"
  | "jobs"
  | "workbench"
  | "questions"
  | "files"
  | "ports"
  | "browser"
  | "access";

export interface PanelTab {
  readonly id: DetailsTab;
  readonly title: string;
  readonly icon: IconName;
}

/** Every module, in the omp app's order: also the bar's order until the person moves one. */
export const PANEL_TABS: readonly PanelTab[] = [
  { id: "progress", title: "Progress", icon: "checklist" },
  { id: "workbench", title: "Workbench", icon: "tray.full" },
  { id: "agents", title: "Agents", icon: "person.2" },
  { id: "files", title: "Files", icon: "folder" },
  { id: "jobs", title: "Jobs", icon: "terminal" },
  { id: "usage", title: "Usage", icon: "gauge.with.dots.needle.33percent" },
  { id: "questions", title: "Questions", icon: "questionmark.bubble" },
  { id: "ports", title: "Ports", icon: "network" },
  { id: "browser", title: "Browser", icon: "globe" },
  { id: "access", title: "Agent access", icon: "laptopcomputer" },
];

/** The modules in the bar; More holds the rest. Five targets (with More) fit a phone at Apple's 44 pt minimum. */
export const BAR_SLOTS = 4;

export function isDetailsTab(value: unknown): value is DetailsTab {
  return PANEL_TABS.some((tab) => tab.id === value);
}

export function tabOf(id: DetailsTab): PanelTab {
  return PANEL_TABS.find((tab) => tab.id === id) ?? (PANEL_TABS[0] as PanelTab);
}

/** A kept order made whole: known modules in its order, each once, then any it lacks in the app's order. */
export function normalizeOrder(saved: unknown): readonly DetailsTab[] {
  const known = Array.isArray(saved) ? saved.filter(isDetailsTab) : [];
  const order = [...new Set(known)];
  for (const tab of PANEL_TABS) if (!order.includes(tab.id)) order.push(tab.id);
  return order;
}

/** The order with `id` moved to `to` (clamped to the list); the others keep their order. */
export function moveTab(
  order: readonly DetailsTab[],
  id: DetailsTab,
  to: number,
): readonly DetailsTab[] {
  const rest = order.filter((tab) => tab !== id);
  if (rest.length === order.length) return order;
  const at = Math.max(0, Math.min(rest.length, to));
  return [...rest.slice(0, at), id, ...rest.slice(at)];
}

/**
 * Where a module dragged in More goes: dropped on one of the bar's slots (`slot:N`), to that place in the bar; dropped
 * on another module (`tile:ID`), to that module's place in the order (out of the bar when that module is in More);
 * dropped anywhere else (`null`), nowhere.
 */
export function placeDropped(
  order: readonly DetailsTab[],
  id: DetailsTab,
  target: string | null,
): readonly DetailsTab[] {
  if (target === null) return order;
  if (target.startsWith("slot:")) {
    const slot = Number(target.slice(5));
    return Number.isInteger(slot) && slot >= 0 && slot < BAR_SLOTS
      ? moveTab(order, id, slot)
      : order;
  }
  if (target.startsWith("tile:")) {
    const other = target.slice(5);
    const at = order.findIndex((tab) => tab === other);
    return at < 0 || other === id ? order : moveTab(order, id, at);
  }
  return order;
}

/** A module dragged up off the bar: out of it, the first of More; the next module of the order takes its slot. */
export function takeOutOfBar(order: readonly DetailsTab[], id: DetailsTab): readonly DetailsTab[] {
  return order.indexOf(id) < BAR_SLOTS ? moveTab(order, id, BAR_SLOTS) : order;
}

/** The module `step` places from `id` in the order (a swipe on the bar), or null past either end. */
export function neighbour(
  order: readonly DetailsTab[],
  id: DetailsTab,
  step: -1 | 1,
): DetailsTab | null {
  const at = order.indexOf(id);
  if (at === -1) return null;
  return order[at + step] ?? null;
}
