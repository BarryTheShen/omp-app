import type { FolderPath, SessionFilePath, ThreadId } from "@omp-app/contracts";
import { desktopBridge } from "../desktop/bridge";
import { writeOverCopies } from "../lastSeen";
import { pageStorages } from "../pageStorages";
import { isPhone } from "../phone";
import {
  arrive,
  became,
  cameBack,
  canGo,
  forget,
  freshIn,
  fromWorkspaces,
  further,
  go,
  isFresh,
  keptPlaces,
  keptStep,
  looksSame,
  lost,
  type Named,
  NEW_CHAT,
  newBox,
  now,
  type Places,
  placesAt,
  readPlaces,
  readStep,
  runOn,
  type Shown,
  type Step,
  samePlace,
  sent,
  setAside,
  takeLeft,
  unforget,
} from "./places";

export const PLACES_KEY = "omp-app.ui.place";
/** Where a version with workspaces kept them: read once and left as it is, so that such a version still starts from it. */
const WORKSPACES_KEY = "omp-app.ui.workspace";

/** What an entry of the browser's history that is the app's own carries. */
interface Entry {
  /** The step (`keptStep`). `floor`: under the first place of a desktop window, whose page before the app nobody goes back to. */
  readonly omp: object | "floor";
}

function entryOf(state: unknown): Step | "floor" | null {
  const kept = (state as Partial<Entry> | null)?.omp;
  return kept === "floor" ? kept : readStep(kept);
}

/** The browser's history and its events: the window's own, or a test's. */
export interface PageHistory {
  readonly history: Pick<History, "state" | "pushState" | "replaceState" | "go">;
  readonly addEventListener: (type: "popstate", heard: (event: { state: unknown }) => void) => void;
  readonly removeEventListener: (
    type: "popstate",
    heard: (event: { state: unknown }) => void,
  ) => void;
}

export interface PlaceStoreOptions {
  /** The folder of the chat list: a new chat begins in it. */
  readonly folder: FolderPath;
  readonly page?: PageHistory;
  readonly storages?: readonly Storage[];
  /** A desktop window has no browser around it: its own keys go back, and its first place is where that ends. */
  readonly inDesktopWindow?: boolean;
  readonly phone?: () => boolean;
}

/**
 * The page's place and the way back and forward (`places.ts`), kept in this browser and in step with the browser's own
 * history: the Back button, Alt+Left, the buttons at a mouse's side and a swipe go through the places as through a
 * site's pages, and a reload stays where it was.
 */
export class PlaceStore {
  readonly #page: PageHistory;
  readonly #storages: readonly Storage[];
  readonly #inDesktopWindow: boolean;
  readonly #phone: () => boolean;
  #places: Places;
  readonly #listeners = new Set<() => void>();
  /** What lies over the whole app (a sheet), the last opened last: a step closes it instead. */
  readonly #sheets: (() => void)[] = [];
  /** Edits not saved in what is shown: asks before it is left, and goes on with `leave`. */
  #asksFirst: ((leave: () => void) => void) | null = null;

  constructor({
    folder,
    page = window,
    storages = pageStorages(),
    inDesktopWindow = desktopBridge() !== null,
    phone = isPhone,
  }: PlaceStoreOptions) {
    this.#page = page;
    this.#storages = storages;
    this.#inDesktopWindow = inDesktopWindow;
    this.#phone = phone;
    this.#places = this.#start(folder);
    this.#keep();
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): Places => this.#places;

  /** Hears the browser's steps for as long as the page shows the app; returns the stop. */
  follow(): () => void {
    this.#page.addEventListener("popstate", this.#onStep);
    return () => this.#page.removeEventListener("popstate", this.#onStep);
  }

  /** Shows a place, what is open over it included, and keeps the one shown now a step back. */
  go(shown: Shown): void {
    this.#leaving(() => {
      const next = go(this.#places, shown);
      if (now(next).n === now(this.#places).n) this.#write(next);
      else {
        this.#places = next;
        this.#page.history.pushState({ omp: keptStep(now(next)) } satisfies Entry, "");
        this.#tell();
      }
    });
  }

  canGo(direction: 1 | -1): boolean {
    return canGo(this.#places, direction, this.#phone());
  }

  /** One step back or forward, where there is one. */
  step(direction: 1 | -1): void {
    if (this.canGo(direction)) this.#leaving(() => this.#page.history.go(direction));
  }

  /** The file over the place closes: the place as it was, a step back where that is the one before. */
  closeFile(): void {
    const here = now(this.#places);
    if (here.file === undefined) return;
    const before = this.#places.steps[this.#places.at - 1];
    if (before !== undefined && before.file === undefined && samePlace(before.place, here.place))
      this.step(-1);
    else this.go({ place: here.place });
  }

  /** From a helper to its chat, a step back where that is the one before (on a phone the list may lie over it there). */
  toChat(): void {
    const { place } = now(this.#places);
    if (place.kind !== "helper") return;
    const before = this.#places.steps[this.#places.at - 1];
    if (before !== undefined && looksSame(before, { place: place.chat }, this.#phone()))
      this.step(-1);
    else this.go({ place: place.chat });
  }

  /** Leaves what is shown for what was shown before it, or for the new chat when nothing was. */
  leave(): void {
    if (this.canGo(-1)) this.step(-1);
    else this.go({ place: NEW_CHAT });
  }

  sent(key: string, program?: string): void {
    this.#write(sent(this.#places, key, program));
  }

  /** The new chat of the box `key` runs on this program; null: on the standard one again. */
  runOn(key: string, program: string | null): void {
    this.#write(runOn(this.#places, key, program));
  }

  became(
    key: string,
    chat: {
      readonly id: ThreadId;
      readonly file: SessionFilePath | null;
      readonly folder: FolderPath;
    },
    was: ThreadId | null = null,
  ): void {
    this.#write(became(this.#places, key, { kind: "chat", ...chat }, was));
  }

  /** The first message of the new chat `key` is not on its way, and no chat came of it. */
  lost(key: string): void {
    this.#write(lost(this.#places, key));
  }

  /** The first message of the new chat `key` came back to its box. */
  cameBack(key: string, id: ThreadId | null, program?: string): void {
    this.#write(cameBack(this.#places, key, id, program));
  }

  /**
   * A chat or an agent is deleted. A page that shows the agent's goes back to what it showed before. The returned undo is
   * for a deletion that was refused.
   */
  forget(deleted: Named): () => void {
    const next = forget(this.#places, deleted);
    const here = now(this.#places);
    const { place } = here;
    const back = { ...this.#places, gone: next.gone };
    if (
      deleted.kind === "agent" &&
      place.kind === "agent" &&
      place.id === deleted.id &&
      canGo(back, -1, this.#phone())
    ) {
      this.#places = back;
      this.step(-1);
    } else this.#write(next);
    return () => this.#write(unforget(this.#places, deleted, here));
  }

  freshIn(folder: FolderPath): void {
    this.#write(freshIn(this.#places, folder));
  }

  takeLeft(key: string | null): void {
    this.#write(takeLeft(this.#places, key));
  }

  /**
   * A new chat of its own for a tour, with an empty box. The returned end brings back New chat's own box, and what was
   * shown before while the tour's chat is still the one shown.
   */
  aside(): () => void {
    const before = now(this.#places).place;
    const key = crypto.randomUUID();
    this.#write(setAside(this.#places, key));
    this.go({ place: NEW_CHAT });
    return () => {
      const { fresh, left } = this.#places;
      // Written to, it is a chat of its own by now, and New chat has gone on already.
      if (fresh.key !== key) return;
      this.takeLeft(left[0] ?? null);
      if (isFresh(now(this.#places).place) && !isFresh(before)) this.leave();
    };
  }

  /** A sheet lies over the app until the returned stop: a step back or forward closes it and goes nowhere. */
  readonly over = (close: () => void): (() => void) => {
    this.#sheets.push(close);
    return () => {
      const at = this.#sheets.lastIndexOf(close);
      if (at >= 0) this.#sheets.splice(at, 1);
    };
  };

  /** What is shown has edits not saved until the returned stop: `ask` hears of each way out of it first. */
  askFirst(ask: (leave: () => void) => void): () => void {
    this.#asksFirst = ask;
    return () => {
      if (this.#asksFirst === ask) this.#asksFirst = null;
    };
  }

  #leaving(leave: () => void): void {
    const ask = this.#asksFirst;
    if (ask === null) leave();
    else
      ask(() => {
        this.#asksFirst = null;
        leave();
      });
  }

  readonly #onStep = ({ state }: { state: unknown }): void => {
    const { history } = this.#page;
    const entry = entryOf(state);
    if (entry === "floor") {
      history.go(1);
      return;
    }
    const here = now(this.#places);
    if (entry === null) {
      // An entry the browser made by itself (the address's `#…` was edited): what is shown stays, a step on.
      this.#write(onwards(this.#places));
      return;
    }
    const more = further(this.#places, entry, this.#phone());
    if (more !== 0) {
      history.go(more);
      return;
    }
    if (entry.n === here.n) return;
    const close = this.#sheets.at(-1);
    if (close !== undefined || this.#asksFirst !== null) {
      history.go(here.n - entry.n);
      if (close !== undefined) close();
      else this.#leaving(() => history.go(entry.n - here.n));
      return;
    }
    this.#places = arrive(this.#places, entry);
    this.#tell();
  };

  /** The places changed, and with them maybe what the entry shown now is. */
  #write(places: Places): void {
    if (places === this.#places) return;
    this.#places = places;
    this.#page.history.replaceState({ omp: keptStep(now(places)) } satisfies Entry, "");
    this.#tell();
  }

  #tell(): void {
    this.#keep();
    for (const listener of [...this.#listeners]) listener();
  }

  #keep(): void {
    const kept = keptPlaces(this.#places);
    for (const storage of this.#storages) writeOverCopies(storage, PLACES_KEY, kept);
  }

  #start(folder: FolderPath): Places {
    const [own, shared] = this.#storages;
    const entry = entryOf(this.#page.history.state);
    const here = entry === "floor" ? null : entry;
    const kept = readPlaces(read(own, PLACES_KEY));
    // This tab has shown the app before: a reload, or a step from another site back to it, is at the entry it left; an
    // address typed again is one entry more.
    if (kept !== null) {
      if (here !== null) return arrive(kept, here);
      const next = onwards(kept);
      this.#page.history.replaceState({ omp: keptStep(now(next)) } satisfies Entry, "");
      return next;
    }
    if (here !== null) return { ...placesAt(here.place, newBox(folder)), steps: [here] };
    // What this tab itself had with workspaces comes before what another tab, updated earlier, shows now.
    const mine = fromWorkspaces(read(own, WORKSPACES_KEY), folder);
    if (mine !== null) return this.#begin(mine);
    const last = readPlaces(read(shared, PLACES_KEY));
    // A desktop window goes on where the last one ended, with its way back; a browser's new tab has none, as with any site.
    return this.#begin(
      last === null
        ? (fromWorkspaces(read(shared, WORKSPACES_KEY), folder) ??
            placesAt(NEW_CHAT, newBox(folder)))
        : this.#inDesktopWindow
          ? { ...last, steps: last.steps.slice(0, last.at + 1) }
          : { ...last, steps: [openedAnew(now(last))], at: 0 },
    );
  }

  /** The browser's history gets the steps up to the one shown, numbered from 0. */
  #begin(places: Places): Places {
    const { history } = this.#page;
    const steps = places.steps.map((step, n) => ({ ...step, n }));
    const entries: Entry[] = steps.map((step) => ({ omp: keptStep(step) }));
    if (this.#inDesktopWindow) entries.unshift({ omp: "floor" });
    const [first, ...rest] = entries;
    history.replaceState(first, "");
    for (const entry of rest) history.pushState(entry, "");
    return { ...places, steps };
  }
}

/** What a new tab shows of another's: a new chat whose first message is on its way is that tab's, which sends it. */
const openedAnew = (step: Step): Step =>
  step.place.kind === "new" && step.place.sent !== undefined ? { ...step, place: NEW_CHAT } : step;

/** One entry more, which shows what is shown now. */
function onwards(places: Places): Places {
  const here = now(places);
  const steps = [...places.steps.slice(0, places.at + 1), { ...here, n: here.n + 1 }];
  return { ...places, steps, at: steps.length - 1 };
}

function read(storage: Storage | undefined, key: string): string | null {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    // A browser that keeps nothing: the app begins afresh at each load.
    return null;
  }
}
