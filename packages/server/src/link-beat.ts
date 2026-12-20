/**
 * The link's beat (`LINK_BEAT_EVERY_MS`, capability `host.link-beat`): a link the server sent nothing on for a beat's
 * time gets a small event no client subscribes to, so a client knows its link is dead from silence alone. The server
 * looks every `LINK_BEAT_LOOK_MS`, so the longest silence of a live link is a beat and a look.
 */
import { LINK_BEAT_EVERY_MS, LINK_BEAT_STREAM, type ServerFrame } from "@omp-app/contracts";

/** How often a link is looked at for a beat. */
export const LINK_BEAT_LOOK_MS = 1_000;

export class LinkBeat {
  #seq = 0;

  /** The beat to send now, or null when the link carried something less than a beat's time ago. */
  due(now: number, lastSentAt: number): ServerFrame | null {
    if (now - lastSentAt < LINK_BEAT_EVERY_MS) return null;
    this.#seq += 1;
    return {
      type: "event",
      stream: LINK_BEAT_STREAM,
      seq: this.#seq,
      payload: null,
    } as ServerFrame;
  }
}
