/**
 * The link's beat (`LINK_BEAT_EVERY_MS`, capability `host.link-beat`): a link the server sent nothing on for a beat's
 * time gets a small event no client subscribes to, so a client knows its link is dead from silence alone. The server
 * looks every `LINK_BEAT_LOOK_MS`, so the longest silence of a live link is a beat and a look.
 */
import {
  LINK_BEAT_EVERY_MS,
  LINK_BEAT_STREAM,
  LINK_COMING_MIN_BYTES,
  type ServerFrame,
} from "@omp-app/contracts";

/** How often a link is looked at for a beat. */
export const LINK_BEAT_LOOK_MS = 1_000;

export class LinkBeat {
  #seq = 0;

  /** The beat that announces a message of `chars` characters about to go, or null for one too small to announce. */
  coming(chars: number): ServerFrame | null {
    if (chars < LINK_COMING_MIN_BYTES) return null;
    this.#seq += 1;
    return {
      type: "event",
      stream: LINK_BEAT_STREAM,
      seq: this.#seq,
      payload: { coming: chars },
    } as ServerFrame;
  }

  /** The beat to send now, or null when the link carried something less than a beat's time (`everyMs`) ago. */
  due(now: number, lastSentAt: number, everyMs = LINK_BEAT_EVERY_MS): ServerFrame | null {
    if (now - lastSentAt < everyMs) return null;
    this.#seq += 1;
    return {
      type: "event",
      stream: LINK_BEAT_STREAM,
      seq: this.#seq,
      payload: null,
    } as ServerFrame;
  }
}
