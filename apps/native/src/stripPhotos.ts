/**
 * The photos tapped in the ＋ panel's row: several at once are fetched side by side (one that is only in iCloud takes
 * seconds, and the next tap must not wait for it) and made ready one at a time, as each whole photo fills the phone's
 * memory while it is made smaller.
 */
import { useRef, useState } from "react";

/** At most this many photos go with one message from the row (a phone's bytes). */
const MOST = 10;

export interface StripPhotos<Photo> {
  /** The ids of the photos in the box, in order. */
  readonly attached: readonly string[];
  /** Tapped and on their way into the box. */
  readonly adding: ReadonlySet<string>;
  readonly problem: string | null;
  /** Attaches the photo; a second tap takes it off, also while it is on its way. */
  toggle(photo: Photo): Promise<void>;
}

export function useStripPhotos<Photo extends { readonly id: string }, File>({
  attachedKeys,
  fetch,
  add,
  remove,
}: {
  /** The keys of what is in the box now: a photo taken off there is no longer chosen here. */
  attachedKeys: ReadonlySet<string>;
  fetch: (photo: Photo) => Promise<File>;
  /** Makes it ready and puts it into the box while it is still wanted; its key there. */
  add: (photo: Photo, file: File, wanted: () => boolean) => Promise<string | null>;
  remove: (key: string) => void;
}): StripPhotos<Photo> {
  /** The photos chosen, in the order they came into the box: their id and their key in it. */
  const [chosen, setChosen] = useState<readonly { readonly id: string; readonly key: string }[]>(
    [],
  );
  const [adding, setAdding] = useState<ReadonlySet<string>>(new Set());
  /** `adding` by now, for a tap before the next drawing. */
  const wanted = useRef(new Set<string>());
  const making = useRef<Promise<unknown>>(Promise.resolve());
  const [problem, setProblem] = useState<string | null>(null);
  const live = chosen.filter((each) => attachedKeys.has(each.key));

  async function toggle(photo: Photo): Promise<void> {
    const { id } = photo;
    const was = live.find((each) => each.id === id);
    if (was !== undefined) {
      remove(was.key);
      return;
    }
    const mine = wanted.current;
    const changed = (): void => setAdding(new Set(mine));
    if (mine.delete(id)) {
      changed();
      return;
    }
    if (live.length + mine.size >= MOST) {
      setProblem(`At most ${MOST} photos go with one message.`);
      return;
    }
    mine.add(id);
    changed();
    setProblem(null);
    try {
      const file = await fetch(photo);
      const before = making.current;
      const made = before.then(() => (mine.has(id) ? add(photo, file, () => mine.has(id)) : null));
      making.current = made.catch(() => undefined);
      const key = await made;
      if (key !== null) setChosen((now) => [...now, { id, key }]);
    } catch (error) {
      if (mine.has(id)) setProblem(error instanceof Error ? error.message : String(error));
    } finally {
      mine.delete(id);
      changed();
    }
  }

  return { attached: live.map((each) => each.id), adding, problem, toggle };
}
