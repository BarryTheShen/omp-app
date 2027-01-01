import {
  AgentId,
  FolderPath,
  SessionFilePath,
  ThreadId,
  WorkspaceRelativePath,
} from "@omp-app/contracts";

/**
 * Where the app stands: one place at a time in its middle (a chat, one of its helpers, the new chat, the dashboard, an
 * agent's page), and the way back and forward through the places before it. The way is the browser's own history (`placeStore.ts`): every step
 * is an entry of it, known by its number.
 */

/** How many steps are kept behind the one shown, and before it. */
export const STEPS = 50;
/** How many deleted chats and agents are remembered, whose steps the browser's history still has. */
const GONE_KEPT = 100;

/** A new chat's box: the name its words are kept under (`ChatDraft.forNewChat`), and the folder the chat begins in. */
export interface NewBox {
  readonly key: string;
  readonly folder: FolderPath;
}

export interface ChatPlace {
  readonly kind: "chat";
  readonly id: ThreadId;
  /** Null for a chat whose first reply still runs: omp writes its file once that reply is done. */
  readonly file: SessionFilePath | null;
  readonly folder: FolderPath;
}

/** One of a chat's helpers (omp's subagents), what it was told and does. Its chat stays open under it. */
export interface HelperPlace {
  readonly kind: "helper";
  /** Its id in its chat. */
  readonly id: string;
  /** Its transcript, where what led to it knows it; else the chat tells. */
  readonly file: SessionFilePath | null;
  readonly chat: ChatPlace;
}

export type Place =
  | ChatPlace
  | HelperPlace
  /** The new chat not begun (`Places.fresh`: there is one); with `sent`, one whose first message went and has no id yet. */
  | { readonly kind: "new"; readonly sent?: NewBox }
  | { readonly kind: "dashboard" }
  | { readonly kind: "agent"; readonly id: AgentId };

/** A file open over the place's room; the side panel stays beside it. */
export interface FileOver {
  readonly folder: FolderPath;
  readonly path: WorkspaceRelativePath;
  /** A file of a message, as it was sent: no Edit, no Save. */
  readonly readOnly?: boolean;
}

/** What the window shows: a place, and what lies over it. */
export interface Shown {
  readonly place: Place;
  readonly file?: FileOver;
  /** On a phone's layout, which shows one of the two: the chat list is in front of the place. */
  readonly list?: true;
}

export interface Step extends Shown {
  /** Its entry in the browser's history: the one before it has the number before. */
  readonly n: number;
}

export interface Places {
  /** In the order they were gone to: numbered without a gap, and never empty. */
  readonly steps: readonly Step[];
  /** The step shown, in `steps`. */
  readonly at: number;
  readonly fresh: NewBox;
  /**
   * New chats that may hold words not sent and that no step leads to: those of other windows of a version with
   * workspaces, and those whose first message came back to its box. New chat goes on with them, one after the other
   * (`takeLeft`).
   */
  readonly left: readonly string[];
  /** The program chosen for a new chat, by its box; the others begin on the person's standard one (`NewChatsOn`). */
  readonly on?: Readonly<Record<string, string>>;
  /** Chats and agents deleted from here (`keyOf`): steps to them are passed over. */
  readonly gone: readonly string[];
}

export const newBox = (folder: FolderPath): NewBox => ({ key: crypto.randomUUID(), folder });

export const placesAt = (place: Place, fresh: NewBox): Places => ({
  steps: [{ n: 0, place }],
  at: 0,
  fresh,
  left: [],
  gone: [],
});

export const now = (places: Places): Step => places.steps[places.at] as Step;

export const NEW_CHAT: Place = { kind: "new" };
/** The new chat that nothing was sent in. */
export const isFresh = (place: Place): boolean => place.kind === "new" && place.sent === undefined;

/** The same place, whether its file is known or not. */
export function samePlace(a: Place, b: Place): boolean {
  if (a.kind === "new") return b.kind === "new" && a.sent?.key === b.sent?.key;
  if (a.kind === "dashboard") return b.kind === "dashboard";
  if (a.kind === "helper") return b.kind === "helper" && a.id === b.id && samePlace(a.chat, b.chat);
  return a.kind === b.kind && a.id === (b as { readonly id: string }).id;
}

/** A chat or an agent, by its id. */
export type Named =
  | { readonly kind: "chat"; readonly id: ThreadId }
  | { readonly kind: "agent"; readonly id: AgentId };

/** What it is deleted by: a helper goes with its chat. */
const keyOf = (place: Place | Named): string =>
  place.kind === "helper"
    ? keyOf(place.chat)
    : place.kind === "chat" || place.kind === "agent"
      ? `${place.kind}:${place.id}`
      : place.kind;

const sameFile = (a: FileOver | undefined, b: FileOver | undefined): boolean =>
  a?.folder === b?.folder && a?.path === b?.path;

/** Whether going from one to the other would show nothing else: on a wide window the list is beside the place anyway. */
export const looksSame = (a: Shown, b: Shown, phone: boolean): boolean =>
  samePlace(a.place, b.place) && sameFile(a.file, b.file) && (!phone || a.list === b.list);

const withNow = (places: Places, shown: Shown): Places => ({
  ...places,
  steps: places.steps.map((step, index) => (index === places.at ? { ...shown, n: step.n } : step)),
});

/** Goes on from here, as a link does in a browser: a step, and nothing forward any more. Where it is already is none. */
export function go(places: Places, shown: Shown): Places {
  const here = now(places);
  // `phone`, so that going from the list to the chat it covers, or back, is a step there; a wide window passes it over.
  if (looksSame(here, shown, true)) {
    const { place } = shown;
    const known =
      (place.kind === "chat" || place.kind === "helper") && place.file === null
        ? here.place
        : place;
    return withNow(places, { ...shown, place: known });
  }
  const steps = [...places.steps.slice(0, places.at + 1), { ...shown, n: here.n + 1 }];
  const kept = steps.slice(-STEPS - 1);
  // A chat that was only stopped is there to be opened again.
  const gone = places.gone.filter((key) => key !== keyOf(shown.place));
  const next: Places = { ...places, steps: kept, at: kept.length - 1, gone };
  return places.steps
    .slice(places.at + 1)
    .reduce(
      (all, { place }) =>
        place.kind === "new" && place.sent !== undefined ? leftOver(all, place.sent.key) : all,
      next,
    );
}

/** The browser went to one of its entries. One that is no longer kept here (more than `STEPS` back) brings its own. */
export function arrive(places: Places, entry: Step): Places {
  const at = places.steps.findIndex((step) => step.n === entry.n);
  if (at >= 0) return { ...places, at };
  return { ...places, steps: [entry], at: 0 };
}

/** A step to a chat or an agent that was deleted. */
const isGone = (places: Places, { place }: Shown): boolean => places.gone.includes(keyOf(place));

const shows = (places: Places, step: Shown, phone: boolean): boolean =>
  !isGone(places, step) && !looksSame(step, now(places), phone);

/**
 * How many entries further the browser has to go, now that it went to `entry`: a deleted chat, and a step that shows
 * what is shown already (what stood on both sides of a deleted chat), are passed over. Back to where it was when there
 * is nothing beyond them. 0: this is the place to show.
 */
export function further(places: Places, entry: Step, phone: boolean): number {
  const direction = Math.sign(entry.n - now(places).n);
  if (direction === 0 || shows(places, entry, phone)) return 0;
  const next = nearest(places, entry.n, direction, phone);
  return (next ?? now(places).n) - entry.n;
}

/** The number of the next step past `n` that shows something else. */
function nearest(places: Places, n: number, direction: number, phone: boolean): number | undefined {
  const beyond = places.steps.filter((step) => Math.sign(step.n - n) === direction);
  if (direction < 0) beyond.reverse();
  return beyond.find((step) => shows(places, step, phone))?.n;
}

export const canGo = (places: Places, direction: 1 | -1, phone: boolean): boolean =>
  nearest(places, now(places).n, direction, phone) !== undefined;

/**
 * The first message of the new chat `key` went: it is a chat of its own, and New chat begins the next one. `program`:
 * what it runs on, which its words keep to from now on, whatever the standard one becomes.
 */
export function sent(places: Places, key: string, program?: string): Places {
  if (places.fresh.key !== key) return places;
  // Of the steps to the new chat only the last one shown was to this one.
  const before = places.steps.slice(0, places.at + 1).findLastIndex(({ place }) => isFresh(place));
  const at = before >= 0 ? before : places.steps.findIndex(({ place }) => isFresh(place));
  const next: Places = {
    ...places,
    steps: places.steps.map((step, index) =>
      index === at ? { ...step, place: { kind: "new", sent: places.fresh } } : step,
    ),
    fresh: newBox(places.fresh.folder),
  };
  return program === undefined ? next : runOn(next, key, program);
}

/** The new chat of the box `key` runs on this program; null: on the standard one again. */
export function runOn(places: Places, key: string, program: string | null): Places {
  if (places.on?.[key] === (program ?? undefined)) return places;
  const { on: before, ...rest } = places;
  // Those of boxes that nothing leads to any more go.
  const there = new Set([
    places.fresh.key,
    ...places.left,
    ...places.steps.flatMap(({ place }) =>
      place.kind === "new" && place.sent !== undefined ? [place.sent.key] : [],
    ),
  ]);
  const on = Object.entries({ ...before, [key]: program }).filter(
    (each): each is [string, string] => each[1] !== null && there.has(each[0]),
  );
  return on.length === 0 ? rest : { ...rest, on: Object.fromEntries(on) };
}

/**
 * The new chat `key`, whose first message went, has its id: every step to it is a step to that chat. `was`: the id it
 * had before, of an omp that ended before the message reached it.
 */
export function became(
  places: Places,
  key: string,
  chat: ChatPlace,
  was: ThreadId | null = null,
): Places {
  const known = runOn(nowKnown(sent(places, key), key, chat, was), key, null);
  // Its box is that chat's: New chat must not go on with it.
  return known.left.includes(key)
    ? { ...known, left: known.left.filter((each) => each !== key) }
    : known;
}

/**
 * The new chat `key` was not begun after all: its first message is not on its way any more, and no chat came of it. Its
 * words may be in its box again.
 */
export function lost(places: Places, key: string): Places {
  const next = nowKnown(places, key, NEW_CHAT);
  return next === places ? places : leftOver(next, key);
}

/**
 * The first message of the new chat `key`, which has the id `id` by now, came back to its box: omp refused it, or it was
 * stopped before its turn. Nothing was said, so no list has the chat, and it is the new chat again. Shown, it stays so,
 * and what was in New chat's box by then comes after it; else New chat finds its words by `left`. `program`: what it
 * runs on, which its words keep to: sent again on the standard one, they would go to another program's model and account.
 */
export function cameBack(
  places: Places,
  key: string,
  id: ThreadId | null,
  program?: string,
): Places {
  if (places.fresh.key === key) return places;
  const next = nowKnown(places, key, NEW_CHAT, id);
  const left = [places.fresh.key, ...places.left.filter((each) => each !== key)];
  const back = isStepTo(key, id)(now(places))
    ? { ...next, fresh: { key, folder: places.fresh.folder }, left }
    : leftOver(next, key);
  return program === undefined ? back : runOn(back, key, program);
}

/** No step leads to the new chat `key` any more: what stands in its box is found by `left`. */
const leftOver = (places: Places, key: string): Places =>
  places.left.includes(key) ? places : { ...places, left: [...places.left, key] };

const isStepTo =
  (key: string, id: ThreadId | null) =>
  ({ place }: Step): boolean =>
    place.kind === "new" ? place.sent?.key === key : place.kind === "chat" && place.id === id;

/** Every step to the new chat `key`, whose first message went, or to the id `was` it had, is one to `place`. */
function nowKnown(places: Places, key: string, place: Place, was: ThreadId | null = null): Places {
  const isIt = isStepTo(key, was);
  if (!places.steps.some(isIt)) return places;
  return {
    ...places,
    steps: places.steps.map((step) => (isIt(step) ? { ...step, place } : step)),
  };
}

/** The chat in the middle, or the one a helper of it, the dashboard or an agent's page lies over: the last one gone to. */
export function chatUnder(places: Places): Extract<Place, { kind: "chat" | "new" }> | null {
  for (let at = places.at; at >= 0; at -= 1) {
    const step = places.steps[at] as Step;
    const { place } = step;
    if (isGone(places, step)) continue;
    if (place.kind === "chat" || place.kind === "new") return place;
    if (place.kind === "helper") return place.chat;
  }
  return null;
}

/** A chat or an agent was deleted: no step leads to it, and a window that shows it shows the new chat. */
export function forget(places: Places, deleted: Named): Places {
  const here = now(places);
  const key = keyOf(deleted);
  const gone = [...places.gone.filter((each) => each !== key), key].slice(-GONE_KEPT);
  const next = { ...places, gone };
  return isGone(next, here)
    ? withNow(next, { place: NEW_CHAT, ...(here.list === true ? { list: true } : {}) })
    : next;
}

/** It was not deleted after all: steps lead to it again, and `step`, which showed it, does so again. */
export function unforget(places: Places, kept: Named, step: Step): Places {
  const key = keyOf(kept);
  return {
    ...places,
    gone: places.gone.filter((each) => each !== key),
    steps:
      keyOf(step.place) === key
        ? places.steps.map((each) => (each.n === step.n && isFresh(each.place) ? step : each))
        : places.steps,
  };
}

/** New chat goes on with what stands in the box `key` of those left over, the ones before it being empty; null: all are. */
export function takeLeft(places: Places, key: string | null): Places {
  if (key === null) return { ...places, left: [] };
  const at = places.left.indexOf(key);
  if (at < 0) return places;
  return {
    ...places,
    fresh: { key, folder: places.fresh.folder },
    left: places.left.slice(at + 1),
  };
}

/** New chat has an empty box for a while, a tour's: its own waits first of those left over. */
export const setAside = (places: Places, key: string): Places => ({
  ...places,
  fresh: { key, folder: places.fresh.folder },
  left: [places.fresh.key, ...places.left],
});

/** The new chat not begun begins in this folder. */
export const freshIn = (places: Places, folder: FolderPath): Places =>
  places.fresh.folder === folder ? places : { ...places, fresh: { key: places.fresh.key, folder } };

/**
 * A step as it is kept: a helper's as its chat's, with the helper beside it. A version from before helpers, gone back to,
 * reads the chat; of a step it cannot read in front it made nothing, and the new chat's words were in no box any more.
 */
export function keptStep(step: Step): object {
  if (step.place.kind !== "helper") return step;
  const { chat, id, file } = step.place;
  return { ...step, place: { ...chat, helper: { id, file } } };
}

/** The places as text, for `readPlaces` at the next start. */
export const keptPlaces = (places: Places): string =>
  JSON.stringify({ ...places, steps: places.steps.map(keptStep) });

/** What is kept, for the next start: null when it cannot be read. */
export function readPlaces(raw: string | null): Places | null {
  const kept = parsed(raw);
  if (kept === null || !Array.isArray(kept.steps)) return null;
  const shown = kept.steps[Number(kept.at)];
  const steps = kept.steps.flatMap((step): Step[] => {
    const read = readStep(step);
    return read === null ? [] : [read];
  });
  const at = steps.findIndex((step) => step.n === record(shown)?.n);
  const fresh = readBox(kept.fresh);
  if (at < 0 || fresh === null) return null;
  // A gap (a step of a kind a later version knew): only what is on this side of it.
  let from = at;
  while (from > 0 && steps[from - 1]?.n === (steps[from] as Step).n - 1) from -= 1;
  let to = at;
  while (steps[to + 1]?.n === (steps[to] as Step).n + 1) to += 1;
  return {
    steps: steps.slice(from, to + 1),
    at: at - from,
    fresh,
    left: strings(kept.left),
    ...(record(kept.on) === null ? {} : { on: stringsBy(record(kept.on) ?? {}) }),
    gone: strings(kept.gone),
  };
}

/** A step as it was kept, or as the browser's history gives it back. */
export function readStep(kept: unknown): Step | null {
  const step = record(kept);
  const place = readPlace(step?.place);
  if (step === null || place === null || !Number.isSafeInteger(step.n)) return null;
  const file = record(step.file);
  const folder = FolderPath.safeParse(file?.folder);
  const path = WorkspaceRelativePath.safeParse(file?.path);
  return {
    n: step.n as number,
    place,
    ...(folder.success && path.success
      ? {
          file: {
            folder: folder.data,
            path: path.data,
            ...(file?.readOnly === true ? { readOnly: true } : {}),
          },
        }
      : {}),
    ...(step.list === true ? { list: true } : {}),
  };
}

function readPlace(kept: unknown): Place | null {
  const place = record(kept);
  if (place?.kind === "dashboard") return { kind: "dashboard" };
  if (place?.kind === "new") {
    const box = readBox(place.sent);
    return box === null ? NEW_CHAT : { kind: "new", sent: box };
  }
  if (place?.kind === "agent") {
    const id = AgentId.safeParse(place.id);
    return id.success ? { kind: "agent", id: id.data } : null;
  }
  if (place?.kind !== "chat") return null;
  const id = ThreadId.safeParse(place.id);
  const folder = FolderPath.safeParse(place.folder);
  if (!id.success || !folder.success) return null;
  const fileOf = (kept: unknown) => SessionFilePath.safeParse(kept).data ?? null;
  const chat = {
    kind: "chat",
    id: id.data,
    file: fileOf(place.file),
    folder: folder.data,
  } as const;
  const helper = record(place.helper);
  return typeof helper?.id === "string" && helper.id !== ""
    ? { kind: "helper", id: helper.id, file: fileOf(helper.file), chat }
    : chat;
}

function readBox(kept: unknown): NewBox | null {
  const box = record(kept);
  const folder = FolderPath.safeParse(box?.folder);
  return folder.success && typeof box?.key === "string" && box.key !== ""
    ? { key: box.key, folder: folder.data }
    : null;
}

/**
 * What a version with workspaces kept (`omp-app.ui.workspace`: tabs, each with a dockview of windows): the window in
 * front is the place, the chats of the others are the way back, the last used the nearest. Null when it cannot be read.
 */
export function fromWorkspaces(raw: string | null, folder: FolderPath): Places | null {
  const kept = parsed(raw);
  const tabs = Array.isArray(kept?.tabs) ? kept.tabs.map(record).filter((tab) => tab !== null) : [];
  const front = tabs.find((tab) => tab.id === kept?.active) ?? tabs[0];
  if (front === undefined) return null;
  const others = tabs.filter((tab) => tab !== front);
  others.sort((a, b) => (Number(a.usedAt) || 0) - (Number(b.usedAt) || 0));
  const back: Place[] = [];
  const left: NewBox[] = [];
  const take = (window: OldWindow): void => {
    if (window.place !== undefined) back.push(window.place);
    if (window.begun !== undefined) left.push(window.begun);
  };
  for (const tab of others) for (const window of windowsOf(tab.layout)) take(window);
  const shown = windowsOf(front.layout);
  // Of a window with a file, or the side panel, the chat beside it.
  const main =
    shown.find((window) => window.focused && isSomewhere(window)) ?? shown.find(isSomewhere);
  for (const window of shown) if (window !== main) take(window);
  const place = main?.place ?? NEW_CHAT;
  const first = main?.begun ?? left.shift();
  const ways = [...back.filter((each) => !samePlace(each, place)).slice(-STEPS), place];
  return {
    steps: ways.map((each, n) => ({ n, place: each })),
    at: ways.length - 1,
    fresh: first ?? newBox(folder),
    left: left.map(({ key }) => key),
    gone: [],
  };
}

interface OldWindow {
  readonly focused: boolean;
  readonly place?: Place;
  /** A new chat: its box, and the folder it was to begin in. */
  readonly begun?: NewBox;
}

const isSomewhere = (window: OldWindow): boolean =>
  window.place !== undefined || window.begun !== undefined;

/** The windows of a workspace, from the left and the top: each group of its dockview, with the pane it showed. */
function windowsOf(layout: unknown): readonly OldWindow[] {
  const dockview = record(layout);
  const panels = record(dockview?.panels);
  const windows: OldWindow[] = [];
  const walk = (node: Record<string, unknown> | null): void => {
    if (Array.isArray(node?.data)) for (const child of node.data) walk(record(child));
    const group = record(node?.data);
    if (group === null || Array.isArray(node?.data)) return;
    const params = record(record(panels?.[String(group.activeView)])?.params);
    windows.push({ focused: group.id === dockview?.activeGroup, ...inWindow(params) });
  };
  walk(record(record(dockview?.grid)?.root));
  return windows;
}

function inWindow(params: Record<string, unknown> | null): Omit<OldWindow, "focused"> {
  const target = record(params?.target);
  if (target?.kind === "new") {
    const begun = readBox({ key: params?.chat, folder: params?.folder });
    return begun === null ? {} : { begun };
  }
  const place = readPlace(
    target?.kind === "existing"
      ? {
          kind: "chat",
          id: target.threadId,
          file: target.sessionFile,
          folder: params?.folder,
        }
      : params?.kind === "new"
        ? null
        : params,
  );
  return place === null ? {} : { place };
}

function parsed(raw: string | null): Record<string, unknown> | null {
  if (raw === null) return null;
  try {
    return record(JSON.parse(raw));
  } catch {
    return null;
  }
}

const record = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;

const stringsBy = (value: Record<string, unknown>): Readonly<Record<string, string>> =>
  Object.fromEntries(
    Object.entries(value).filter((each): each is [string, string] => typeof each[1] === "string"),
  );

const strings = (value: unknown): readonly string[] =>
  Array.isArray(value) ? value.filter((each): each is string => typeof each === "string") : [];
