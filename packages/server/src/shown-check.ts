/**
 * Whether the apps show what their chats have said. Each app says every few seconds how far the chats on its screen are
 * (`A0.app.reportShown`); one that is behind for longer than a slow link explains is logged with where the first missing
 * event is, and told, so it can read the chat again. The owner looked at a chat that had stopped updating while replies
 * came in, and nothing had noticed (Dec 22); the more is held back or left out on slow links, the more this is needed.
 */
import {
  chatSessionEventStream,
  type ShownAnswer,
  type ShownReport,
  type ShownWhere,
  type StreamKey,
} from "@omp-app/contracts";
import type { StreamPlace } from "./paced-link";
import type { EventReplayHub } from "./replay";

/** An event is not missed before it is this old: a slow link's round trip, and the app's own drawing. */
const LATE_MS = 10_000;
/** A link that has answered no ping for this long shows its chats to nobody (each is pinged every 5 s). */
const SILENT_MS = 20_000;
/** The most chats whose shown place is kept. */
const MOST_SHOWN = 500;

type Behind = ShownAnswer["behind"][number];
interface PlacingLink {
  placeOf(stream: StreamKey): StreamPlace;
}

/** The open links by connection, which say where a chat's events are, and what was told of chats behind on each. */
export class OpenLinks {
  readonly #links = new Map<
    string,
    { readonly link: PlacingLink; readonly told: Map<string, Behind>; heardAt: number | undefined }
  >();
  /** Each chat's newest event that was on any screen. */
  readonly #shown = new Map<string, number>();

  set(connectionId: string, link: PlacingLink | undefined): void {
    if (link === undefined) this.#links.delete(connectionId);
    else this.#links.set(connectionId, { link, told: new Map(), heardAt: undefined });
  }

  /** A link's app answered a ping. */
  heard(connectionId: string, now = Date.now()): void {
    const open = this.#links.get(connectionId);
    if (open !== undefined) open.heardAt = now;
  }

  /** Whether a link is gone without a word, as a phone's in a lift: it stays open for two minutes. */
  silent(connectionId: string, now = Date.now()): boolean {
    const heardAt = this.#links.get(connectionId)?.heardAt;
    return heardAt !== undefined && now - heardAt > SILENT_MS;
  }

  /** An app says which event is the newest on its screen, for each chat it shows. */
  show(chats: ShownReport["chats"]): void {
    for (const { threadId, shown } of chats) {
      const before = this.#shown.get(threadId) ?? 0;
      this.#shown.delete(threadId);
      this.#shown.set(threadId, Math.max(before, shown));
    }
    for (const threadId of this.#shown.keys()) {
      if (this.#shown.size <= MOST_SHOWN) break;
      this.#shown.delete(threadId);
    }
  }

  /** The newest event of a chat that was on a screen; 0 for a chat no app said. */
  shownOf(threadId: string): number {
    return this.#shown.get(threadId) ?? 0;
  }

  placeOf(connectionId: string, stream: StreamKey): StreamPlace | undefined {
    return this.#links.get(connectionId)?.link.placeOf(stream);
  }

  /**
   * What of `behind` is worth a line in the log: a chat newly behind, one whose missing event is somewhere else now, and
   * one behind for twice as long as when last told. The app says it every few seconds.
   */
  news(connectionId: string, behind: readonly Behind[]): readonly Behind[] {
    const told = this.#links.get(connectionId)?.told;
    if (told === undefined) return [];
    for (const threadId of told.keys())
      if (!behind.some((one) => one.threadId === threadId)) told.delete(threadId);
    return behind.filter((one) => {
      const last = told.get(one.threadId);
      if (last !== undefined && last.where === one.where && one.ms < last.ms * 2) return false;
      told.set(one.threadId, one);
      return true;
    });
  }
}

/** Where the first event is that the app does not show, given how far the chat is and where its events are. */
export function whereMissing(
  chat: { readonly shown: number; readonly arrived: number },
  newest: number,
  place: StreamPlace,
): ShownWhere {
  if (chat.arrived > chat.shown) return "not-drawn";
  if (place.from === null) return "not-followed";
  if (place.arrived > chat.arrived) return "lost";
  if (place.sent > chat.arrived) return "on-the-way";
  return place.waiting > 0 || place.sent < newest ? "waiting" : "lost";
}

export function behindOf(
  report: ShownReport,
  replay: Pick<EventReplayHub, "latestSeq" | "saidAt">,
  placeOf: (stream: StreamKey) => StreamPlace | undefined,
  now: number,
): ShownAnswer["behind"] {
  return report.chats.flatMap(({ threadId, ...said }) => {
    const stream = chatSessionEventStream(threadId);
    const place = placeOf(stream);
    if (place === undefined) return [];
    // What came before the app followed the chat it has from the chat's file.
    const from = place.from ?? 0;
    const chat = { shown: Math.max(said.shown, from), arrived: Math.max(said.arrived, from) };
    const newest = replay.latestSeq(stream);
    if (newest <= chat.shown) return [];
    const ms = now - (replay.saidAt(stream, chat.shown + 1) ?? now);
    if (ms < LATE_MS) return [];
    return [{ threadId, where: whereMissing(chat, newest, place), by: newest - chat.shown, ms }];
  });
}
