/**
 * What a page loads once, when it is first wanted (a script of its own, a list): later calls get the same. One that fails
 * is tried again by the next call.
 */
export function oncePerPage<T>(load: () => Promise<T>): () => Promise<T> {
  let loading: Promise<T> | undefined;
  return () => {
    if (loading === undefined) {
      const mine = load();
      loading = mine;
      mine.catch(() => {
        if (loading === mine) loading = undefined;
      });
    }
    return loading;
  };
}
