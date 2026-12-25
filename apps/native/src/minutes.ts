const MINUTE_MS = 60_000;

/** The minutes as they go by, for words that say how long ago something was: told at each full one. */
export const minutes = {
  getSnapshot: (): number => Math.floor(Date.now() / MINUTE_MS),
  subscribe: (heard: () => void): (() => void) => {
    let timer: ReturnType<typeof setTimeout>;
    const wait = (): void => {
      timer = setTimeout(
        () => {
          wait();
          heard();
        },
        MINUTE_MS - (Date.now() % MINUTE_MS),
      );
    };
    wait();
    return () => clearTimeout(timer);
  },
};
