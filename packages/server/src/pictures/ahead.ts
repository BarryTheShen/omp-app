import { AppFailure, aheadId, type PicturePart, PicturesPort } from "@omp-app/contracts";
import type { PortRegistration } from "../registry/ports";

/** Kept in memory: what a few devices have in their message boxes, and never a chat's history. */
const MOST_CHARS = 64 * 1024 * 1024;
/** A picture nobody named or sent for this long is let go. */
const KEPT_MS = 60 * 60_000;
const LOOK_MS = 5 * 60_000;

interface Kept {
  readonly parts: (string | undefined)[];
  left: number;
  chars: number;
  usedAt: number;
}

/**
 * The pictures that went up ahead of their messages (`A0.pictures`), and their way back into them (`filled`). In memory only:
 * a server that is replaced has none, and the app then sends the message with its pictures inside.
 */
export class PicturesAhead {
  readonly #kept = new Map<string, Kept>();
  readonly #now: () => number;
  readonly #most: number;
  #chars = 0;
  #looks: ReturnType<typeof setInterval> | undefined;

  constructor(options: { readonly now?: () => number; readonly most?: number } = {}) {
    this.#now = options.now ?? Date.now;
    this.#most = options.most ?? MOST_CHARS;
  }

  part({ id, at, parts, data }: PicturePart): { whole: boolean } {
    let kept = this.#kept.get(id);
    if (kept === undefined || kept.parts.length !== parts) {
      this.#forget(id);
      kept = { parts: Array.from({ length: parts }), left: parts, chars: 0, usedAt: 0 };
    }
    // The newest last: the oldest is the first to go.
    this.#kept.delete(id);
    this.#kept.set(id, kept);
    kept.usedAt = this.#now();
    if (at < parts && kept.parts[at] === undefined) {
      kept.parts[at] = data;
      kept.left -= 1;
      kept.chars += data.length;
      this.#chars += data.length;
    }
    for (const oldest of this.#kept.keys()) {
      if (this.#chars <= this.#most || oldest === id) break;
      this.#forget(oldest);
    }
    this.#looks ??= setInterval(() => this.#letGo(), LOOK_MS).unref();
    return { whole: kept.left === 0 };
  }

  get registration(): PortRegistration {
    return {
      port: PicturesPort,
      context: undefined,
      handlers: {
        part: async (args: unknown) => this.part(args as PicturePart),
      },
    };
  }

  #forget(id: string): void {
    const kept = this.#kept.get(id);
    if (kept === undefined) return;
    this.#kept.delete(id);
    this.#chars -= kept.chars;
    if (this.#kept.size > 0) return;
    clearInterval(this.#looks);
    this.#looks = undefined;
  }

  /**
   * A call's arguments with the pictures its message names in their place: `images` of a thread's post, or of the message a
   * chat's request carries (`params.images`). The arguments themselves when none is named.
   */
  filled(args: unknown): unknown {
    if (!isRecord(args)) return args;
    const images = this.#inPlace(args.images);
    if (images !== args.images) return { ...args, images };
    if (!isRecord(args.params)) return args;
    const theirs = this.#inPlace(args.params.images);
    return theirs === args.params.images
      ? args
      : { ...args, params: { ...args.params, images: theirs } };
  }

  #inPlace(images: unknown): unknown {
    if (!Array.isArray(images)) return images;
    const named = images.some((image) => idOf(image) !== null);
    if (!named) return images;
    return images.map((image: unknown) => {
      const id = idOf(image);
      if (id === null) return image;
      const kept = this.#kept.get(id);
      if (kept === undefined || kept.left > 0)
        throw new AppFailure({
          code: "not_found",
          notFoundReason: "picture_gone",
          message: "A picture of this message is no longer on the server.",
          retryable: true,
        });
      kept.usedAt = this.#now();
      return { ...(image as object), data: kept.parts.join("") };
    });
  }

  #letGo(): void {
    const until = this.#now() - KEPT_MS;
    for (const [id, kept] of [...this.#kept]) if (kept.usedAt < until) this.#forget(id);
  }
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const idOf = (image: unknown): string | null =>
  isRecord(image) && typeof image.data === "string" ? aheadId(image.data) : null;
