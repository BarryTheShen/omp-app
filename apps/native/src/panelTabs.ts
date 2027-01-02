/**
 * The right panel's modules and the order of its tab bar: the first `BAR_SLOTS` sit in the bar at the panel's foot, the
 * rest under More. The person's order is kept on the phone (`detailsTab.ts`); a module a newer build adds goes last, one
 * an older order names that this build lacks is dropped.
 */
import type { SymbolViewProps } from "expo-symbols";
import type { ChatFeature, Lacks } from "../../ui/src/chat/harness";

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
  /** What it shows of a chat: a chat with none of these has no such module. Left out: it is every chat's. */
  readonly needs?: readonly ChatFeature[];
}

/** Every module, in the web app's order (`PANELS`): also the bar's order until the person moves one. */
export const PANEL_TABS: readonly PanelTab[] = [
  { id: "workbench", title: "Workbench", icon: "tray.full", needs: ["appTools"] },
  { id: "progress", title: "Progress", icon: "checklist", needs: ["goal", "plan", "todos"] },
  { id: "files", title: "Files", icon: "folder" },
  { id: "jobs", title: "Jobs", icon: "terminal", needs: ["jobs"] },
  { id: "agents", title: "Subagents", icon: "person.2", needs: ["subagents"] },
  { id: "usage", title: "Usage", icon: "gauge.with.dots.needle.33percent" },
  { id: "questions", title: "Side questions", icon: "questionmark.bubble", needs: ["asides"] },
  { id: "ports", title: "Ports", icon: "point.3.connected.trianglepath.dotted" },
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

/** The modules of a chat that lacks `lacks`, in the person's order. */
export function tabsOf(order: readonly DetailsTab[], lacks: Lacks): readonly DetailsTab[] {
  if (lacks.size === 0) return order;
  return order.filter((id) => {
    const { needs } = tabOf(id);
    return needs === undefined || needs.some((each) => !lacks.has(each));
  });
}

/** The person's whole order once they moved the modules a chat has into `shown`'s: those it lacks keep their places. */
export function withOrder(
  order: readonly DetailsTab[],
  shown: readonly DetailsTab[],
): readonly DetailsTab[] {
  const next = shown.values();
  return order.map((id) => (shown.includes(id) ? (next.next().value ?? id) : id));
}

/** The order with `id` moved to `to` (clamped to the list); the others keep their order. */
export function moveTab(
  order: readonly DetailsTab[],
  id: DetailsTab,
  to: number,
): readonly DetailsTab[] {
  "worklet";
  const rest = order.filter((tab) => tab !== id);
  if (rest.length === order.length) return order;
  const at = Math.max(0, Math.min(rest.length, to));
  return [...rest.slice(0, at), id, ...rest.slice(at)];
}

/**
 * Edit's list (More → Edit): every module once, in the order, a row each; "In the bar" above the first and "More"
 * above the first past the bar, each label taking `EDIT_LABEL`.
 */
export const EDIT_ROW = 52;
export const EDIT_LABEL = 32;

/** Where row `index` of Edit's list starts. */
export function editTop(index: number): number {
  "worklet";
  return EDIT_LABEL + index * EDIT_ROW + (index >= BAR_SLOTS ? EDIT_LABEL : 0);
}

/**
 * The place a row dragged with its middle at `middle` takes in Edit's list of `count` rows: the row it is over; over
 * the "More" label, the bar's last place in its upper half and More's first in its lower half.
 */
export function editIndexAt(middle: number, count: number): number {
  "worklet";
  const barEnd = editTop(BAR_SLOTS - 1) + EDIT_ROW;
  const index =
    middle < barEnd + EDIT_LABEL / 2
      ? Math.min(BAR_SLOTS - 1, Math.floor((middle - EDIT_LABEL) / EDIT_ROW))
      : Math.max(BAR_SLOTS, BAR_SLOTS + Math.floor((middle - editTop(BAR_SLOTS)) / EDIT_ROW));
  return Math.max(0, Math.min(count - 1, index));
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
