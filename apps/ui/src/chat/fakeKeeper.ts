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

/** For the tests that stand in for the browser's own store (`idb-keyval`): the same device; a step reads after `until`. */
export const fakeStore = (kept: Map<string, string>, until = async (): Promise<void> => {}) => ({
  ...fakeKeeper(kept),
  promisifyRequest: async () => undefined,
  createStore: () => (_mode: string, step: (store: object) => unknown) =>
    step({
      get: (key: string) => {
        const request: { result?: string | undefined; onsuccess?: () => void } = {};
        void until().then(() => {
          request.result = kept.get(key);
          request.onsuccess?.();
        });
        return request;
      },
      put: (text: string, key: string) => void kept.set(key, text),
      delete: (key: string) => void kept.delete(key),
      transaction: {},
    }),
});
