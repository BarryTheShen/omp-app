/**
 * A scope's status as a page or the phone app shows it (`A0.status`, plan `.data/docs/status-stream/PLAN.md` modules 3
 * and 4): the copy this device kept last, shown at once; then the server's, read and followed in one round trip; then
 * each section as it changes. After a reconnect the client resumes the stream from its last event and nothing is read
 * again. One feed per scope and client, shared by every panel that shows it, held while any of them does.
 */
import type { AppClient } from "@omp-app/client";
import { type StatusChange, StatusPort, type StatusScope } from "@omp-app/contracts";
import { ReadAgain } from "../follow";

/** Where a device keeps each scope's last sections (the phone: a file; the web: its storage). */
export interface StatusKeep {
  load(scope: StatusScope): Record<string, unknown> | null;
  save(scope: StatusScope, sections: Record<string, unknown>): void;
}

export class StatusFeed {
  readonly #client: AppClient;
  readonly #scope: StatusScope;
  readonly #keep: StatusKeep | undefined;
  readonly #listeners = new Set<() => void>();
  /** Each section's value and the stream's event it came with (0: the kept copy, or a read). */
  #sections = new Map<string, { readonly value: unknown; readonly seq: number }>();
  #live = false;
  #stopped = false;
  #stop: (() => void) | undefined;
  readonly #again = new ReadAgain(() => void this.#read());

  constructor(client: AppClient, scope: StatusScope, keep?: StatusKeep) {
    this.#client = client;
    this.#scope = scope;
    this.#keep = keep;
    const kept = keep?.load(scope);
    if (kept)
      for (const [name, value] of Object.entries(kept)) this.#sections.set(name, { value, seq: 0 });
  }

  /** Whether the server's own values came (not only the kept copy). */
  get live(): boolean {
    return this.#live;
  }

  section<T>(name: string): T | undefined {
    return this.#sections.get(name)?.value as T | undefined;
  }

  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /**
   * Follows the scope: the subscribe and the read go together. A subscribe the link lost before its answer is made
   * again, with a read, once the link is back (a subscribed stream the client resumes by itself).
   */
  start(): void {
    let held: Promise<{ unsubscribe(): Promise<void> } | null> | undefined;
    const subscribe = (): void => {
      held = this.#client
        .subscribe(StatusPort, "changed", {
          scope: this.#scope,
          afterSeq: 0,
          onEvent: (change: StatusChange, seq: number) =>
            this.#apply(change.section, change.value, seq),
        })
        .catch(() => null);
      void this.#read();
    };
    const stopState = this.#client.onConnectionState((event) => {
      if (event.state !== "open" || this.#stopped) return;
      void held?.then((subscription) => {
        if (subscription === null && !this.#stopped) subscribe();
      });
    });
    const stopResync = this.#client.onResync((event) => {
      // History the server no longer holds: read the scope again.
      if (!event.stream?.endsWith(`/${this.#scope}`)) return;
      // Another run of the server counts its events from the start again: by the last run's numbers its answer looked
      // older than what is shown and was left out, and chats that had gone on stood as paused for an hour (2026-12-24).
      if (event.reason === "instance-changed")
        for (const [name, { value }] of this.#sections) this.#sections.set(name, { value, seq: 0 });
      void this.#read();
    });
    this.#stop = () => {
      stopState();
      stopResync();
      void held?.then((subscription) => subscription?.unsubscribe()).catch(() => undefined);
    };
    subscribe();
  }

  dispose(): void {
    this.#stopped = true;
    this.#again.over();
    this.#stop?.();
    this.#listeners.clear();
  }

  async #read(): Promise<void> {
    try {
      const read = await this.#client.port(StatusPort).read({ scope: this.#scope });
      if (this.#stopped) return;
      let changed = false;
      for (const [name, value] of Object.entries(read.sections)) {
        // A section an event brought after the read's point stays as the event has it.
        if ((this.#sections.get(name)?.seq ?? 0) > read.seq) continue;
        this.#sections.set(name, { value, seq: read.seq });
        changed = true;
      }
      this.#live = true;
      this.#again.over();
      if (changed) this.#changed();
    } catch {
      // The stream's events still come, but only of what changes.
      if (!this.#stopped) this.#again.failed();
    }
  }

  #apply(name: string, value: unknown, seq: number): void {
    if (this.#stopped) return;
    this.#sections.set(name, { value, seq });
    this.#live = true;
    this.#changed();
  }

  #changed(): void {
    this.#keep?.save(
      this.#scope,
      Object.fromEntries([...this.#sections].map(([name, kept]) => [name, kept.value])),
    );
    for (const listener of [...this.#listeners]) listener();
  }
}

/** The feeds in use, one per client and scope, each with how many panels hold it. */
const feeds = new WeakMap<AppClient, Map<StatusScope, { feed: StatusFeed; holders: number }>>();

/**
 * The scope's feed for `client`, started on first use and stopped when the last panel lets it go (the function this
 * returns); null when the server has no status hub, or not this scope (an older one: the panel reads as it did).
 */
export function holdStatus(
  client: AppClient,
  scope: StatusScope,
  keep?: StatusKeep,
): { readonly feed: StatusFeed; readonly release: () => void } | null {
  if (!client.hasCapability("host.status")) return null;
  if (scope === "threads" && !client.hasCapability("host.threads-shared")) return null;
  let byScope = feeds.get(client);
  if (byScope === undefined) {
    byScope = new Map();
    feeds.set(client, byScope);
  }
  let held = byScope.get(scope);
  if (held === undefined) {
    const feed = new StatusFeed(client, scope, keep);
    held = { feed, holders: 0 };
    byScope.set(scope, held);
    feed.start();
  }
  held.holders += 1;
  const entry = held;
  let released = false;
  return {
    feed: entry.feed,
    release: () => {
      if (released) return;
      released = true;
      entry.holders -= 1;
      if (entry.holders > 0) return;
      byScope?.delete(scope);
      entry.feed.dispose();
    },
  };
}

/** What a panel shows of one section: its value, whether the server's came, whether the server has a hub. */
export interface StatusView<T> {
  readonly value: T | undefined;
  readonly live: boolean;
  readonly hub: boolean;
}

/**
 * Follows one section of a scope for a panel, calling `show` with each new view; returns the stop. Until the server's
 * welcome comes (the app or page starts before its link is up) nobody knows whether the server has a hub: `hub` is true
 * meanwhile, so the panel makes none of its old reads, and at the welcome the feed starts, or `hub` turns false on an
 * older server. Until 2026-12-20 the check ran once, when the panel mounted: a phone app that started before its link
 * was up read the old way for good, the whole running list again after every reconnect (10 reads in 9 minutes).
 */
export function followStatusSection<T>(
  client: AppClient,
  scope: StatusScope,
  name: string,
  keep: StatusKeep | undefined,
  show: (view: StatusView<T>) => void,
): () => void {
  let held: ReturnType<typeof holdStatus> = null;
  let stopFeed: (() => void) | undefined;
  let stopWait: (() => void) | undefined;
  const start = (): boolean => {
    held = holdStatus(client, scope, keep);
    if (held === null) return false;
    const feed = held.feed;
    const draw = (): void => show({ value: feed.section<T>(name), live: feed.live, hub: true });
    draw();
    stopFeed = feed.onChange(draw);
    return true;
  };
  if (!start()) {
    const welcomed = client.connectionState === "open";
    show({ value: undefined, live: false, hub: !welcomed });
    if (!welcomed)
      stopWait = client.onConnectionState((event) => {
        if (event.state !== "open" || stopWait === undefined) return;
        stopWait();
        stopWait = undefined;
        if (!start()) show({ value: undefined, live: false, hub: false });
      });
  }
  return () => {
    stopWait?.();
    stopWait = undefined;
    stopFeed?.();
    held?.release();
  };
}
