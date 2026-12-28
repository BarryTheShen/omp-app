import type { DraftKeeper } from "./drafts";

/** For the tests: a device that keeps its texts in `kept`. */
export const fakeKeeper = (kept: Map<string, string>): DraftKeeper => ({
  get: async (key) => kept.get(key),
  set: async (key, text) => void kept.set(key, text),
  del: async (key) => void kept.delete(key),
  update: async (key, change) => {
    const next = change(kept.get(key));
    if (next === undefined) kept.delete(key);
    else kept.set(key, next);
  },
});
