/**
 * Which finds of a look at the screen are told (`misfits.ts` on a page, `MisfitWatch.tsx` on the phone): one that still
 * stands at a second look a moment later, and each place once a day.
 */

/** Something that does not fit: what is wrong with it, where by the app's own names, and how much of it is missing. */
export interface Find {
  readonly kind: string;
  readonly place: string;
  readonly px: number;
}

/** Where this device keeps the places it told today. */
export interface Kept {
  readonly read: () => string | null;
  readonly write: (told: string) => void;
}

/** The most places told in a day: a screen all wrong is told of by these. */
const MOST_A_DAY = 40;

/** What a find is told by. */
export const nameOf = ({ kind, place }: Find): string => `${kind}: ${place}`.slice(0, 120);

export class Finds<T extends Find> {
  readonly #kept: Kept;
  readonly #today: () => string;
  /** What the first look found, until the second. */
  #first: ReadonlyMap<string, T> | null = null;

  constructor(kept: Kept, today: () => string = () => new Date().toISOString().slice(0, 10)) {
    this.#kept = kept;
    this.#today = today;
  }

  /** Whether the next look is a second one. */
  get wantsSecond(): boolean {
    return this.#first !== null;
  }

  /** The screen changed since the first look. */
  forget(): void {
    this.#first = null;
  }

  /** What to tell now of what a look found; null when it wants a second look first. */
  seen(found: readonly T[]): readonly T[] | null {
    const told = this.#told();
    const news = new Map(
      found.flatMap((one) => (told.has(nameOf(one)) ? [] : [[nameOf(one), one] as const])),
    );
    const first = this.#first;
    if (first === null && news.size > 0) {
      this.#first = news;
      return null;
    }
    this.#first = null;
    const telling = [...news]
      .filter(([name, one]) => Math.abs((first?.get(name)?.px ?? Number.NaN) - one.px) <= 1)
      .slice(0, MOST_A_DAY - told.size);
    if (telling.length > 0) {
      const places = [...told, ...telling.map(([name]) => name)];
      this.#kept.write(JSON.stringify({ day: this.#today(), places }));
    }
    return telling.map(([, one]) => one);
  }

  /** The places told today. */
  #told(): ReadonlySet<string> {
    try {
      const kept: unknown = JSON.parse(this.#kept.read() ?? "null");
      const { day, places } = (kept ?? {}) as { day?: unknown; places?: unknown };
      if (day === this.#today() && Array.isArray(places)) return new Set(places.map(String));
    } catch {
      // Not what this wrote: told again.
    }
    return new Set();
  }
}
