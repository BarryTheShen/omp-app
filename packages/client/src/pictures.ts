import { AppFailure, PICTURE_PART, PicturesPort, pictureAhead } from "@omp-app/contracts";
import type { AppClient } from "./client";

/**
 * How many parts are on the line at once: few fill a thin line that takes half a second to the server and back, and hold up
 * nothing else on it; one more with each answer that comes quickly, for a line that could carry the whole picture at once.
 */
const FEW = 2;
const MANY = 16;
const QUICK_MS = 250;
const SLOW_MS = 1_000;
/** Smaller than this it goes in its message, which is as fast. */
const WORTH_CHARS = 16 * 1024;

/** An id for one picture's way up (the iPhone's Hermes has no `crypto.randomUUID`). */
const newId = (): string =>
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2).padEnd(12, "0")}`;

interface Going {
  readonly id: string;
  /** Whether all of it is on the server; false when it was stopped, or did not get there. */
  readonly there: Promise<boolean>;
  /** In a message that is being sent: it goes on whatever its box holds. */
  claimed: boolean;
  stopped: boolean;
}

interface Picture {
  readonly data: string;
}

/**
 * The pictures of the message boxes on their way to the server before their messages (`A0.pictures`), each known by its
 * base64. A box tells what it holds (`start`, `drop`); a message goes through `send`, which names what went ahead. On a
 * server without `host.pictures-ahead`, or when anything goes wrong, the message has its pictures inside, as ever.
 */
export class PicturesAhead {
  readonly #client: Pick<AppClient, "hasCapability" | "port">;
  readonly #clock: () => number;
  readonly #going = new Map<string, Going>();
  /** One picture after the other: the first is there sooner than with all of them side by side. */
  #last: Promise<unknown> = Promise.resolve();
  /** The messages of a chat or thread whose pictures are not named yet: a later one does not overtake them. */
  readonly #lines = new Map<string, Promise<unknown>>();

  constructor(client: Pick<AppClient, "hasCapability" | "port">, clock: () => number = Date.now) {
    this.#client = client;
    this.#clock = clock;
  }

  /** A picture is in a message box: it starts its way. */
  start({ data }: Picture): void {
    if (data.length < WORTH_CHARS || !this.#client.hasCapability("host.pictures-ahead")) return;
    if (this.#going.get(data)?.stopped === false) return;
    const going = { id: newId(), claimed: false, stopped: false };
    const there = this.#last.then(() => this.#carry(going, data)).catch(() => false);
    this.#last = there;
    this.#going.set(data, Object.assign(going, { there }));
  }

  /** It is in the box no more: unless it left with a message, the rest of it stays here. */
  drop({ data }: Picture): void {
    const going = this.#going.get(data);
    if (going === undefined || going.claimed) return;
    going.stopped = true;
    this.#going.delete(data);
  }

  /** A message with these is about to be sent: they go on though they leave their box. */
  claim(images: readonly Picture[]): void {
    for (const { data } of images) {
      const going = this.#going.get(data);
      if (going !== undefined) going.claimed = true;
    }
  }

  /**
   * Sends a message with its pictures by name, once the last of them is up; and once more with them inside when the server
   * has let go of one (it was replaced meanwhile). `line`: the chat or thread it is for, whose messages keep their order.
   * `waits` may end its wait: taken back meanwhile, it holds up its line no longer. One that did not go leaves its
   * pictures to the box it came from.
   */
  async send<T extends Picture, Answer>(
    line: string,
    images: readonly T[],
    send: (images: readonly T[]) => Promise<Answer>,
    waits: <Up>(wait: Promise<Up>) => Promise<Up> = (wait) => wait,
  ): Promise<Answer> {
    const before = this.#lines.get(line);
    const going = images.some(({ data }) => this.#going.has(data));
    if (before === undefined && !going) return send(images);
    this.claim(images);
    const named = waits(Promise.resolve(before).then(() => this.#named(images)));
    const over: Promise<void> = named
      .catch(() => undefined)
      .then(() => {
        if (this.#lines.get(line) === over) this.#lines.delete(line);
      });
    this.#lines.set(line, over);
    try {
      const answer = await send(await named);
      for (const { data } of images) this.#going.delete(data);
      return answer;
    } catch (failure) {
      const gone =
        failure instanceof AppFailure && failure.appError.notFoundReason === "picture_gone";
      if (!gone) {
        for (const { data } of images) {
          const picture = this.#going.get(data);
          if (picture !== undefined) picture.claimed = false;
        }
        throw failure;
      }
      for (const { data } of images) this.#going.delete(data);
      return send(images);
    }
  }

  #named<T extends Picture>(images: readonly T[]): Promise<readonly T[]> {
    return Promise.all(
      images.map(async (image) => {
        const going = this.#going.get(image.data);
        return going !== undefined && (await going.there)
          ? { ...image, data: pictureAhead(going.id) }
          : image;
      }),
    );
  }

  /** Brings a picture up; whether the server has all of it then. */
  #carry(going: Pick<Going, "id" | "stopped">, data: string): Promise<boolean> {
    const port = this.#client.port(PicturesPort);
    const parts = Math.ceil(data.length / PICTURE_PART);
    let next = 0;
    let onWay = 0;
    let beside = FEW;
    let whole = false;
    return new Promise((resolve, reject) => {
      const more = (): void => {
        while (next < parts && onWay < beside && !going.stopped) {
          const at = next;
          const part = data.slice(at * PICTURE_PART, (at + 1) * PICTURE_PART);
          const asked = this.#clock();
          next += 1;
          onWay += 1;
          port.part({ id: going.id, at, parts, data: part }).then((answer) => {
            const took = this.#clock() - asked;
            if (took < QUICK_MS) beside = Math.min(beside + 1, MANY);
            else if (took > SLOW_MS) beside = FEW;
            onWay -= 1;
            whole ||= answer.whole;
            more();
          }, reject);
        }
        if (onWay === 0) resolve(whole);
      };
      more();
    });
  }
}

const ofClient = new WeakMap<object, PicturesAhead>();
/** The pictures on their way over a client's link. */
export function picturesAhead(client: Pick<AppClient, "hasCapability" | "port">): PicturesAhead {
  let pictures = ofClient.get(client);
  if (pictures === undefined) {
    pictures = new PicturesAhead(client);
    ofClient.set(client, pictures);
  }
  return pictures;
}
