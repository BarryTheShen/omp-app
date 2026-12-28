// The inbox's words and marks, as the web's bell (`apps/ui/src/inbox/InboxButton.tsx`): each row's state in omp's
// words where omp has them ("Stopped with error" is its desktop notification's), and its dot's colour.

/** Each row's state, as the web says it. */
export const SAID = {
  waiting: "Waiting for you",
  done: "Done",
  error: "Stopped with error",
  crashed: "The chat's program quit unexpectedly",
  unstarted: "The chat's program could not start",
};

/** Each row's dot: the theme's colour by name (`warn`, `ok`, `bad`). */
export const DOT = {
  waiting: "warn",
  done: "ok",
  error: "bad",
  crashed: "bad",
  unstarted: "bad",
};

/** The rows from the session's `inbox` (JSON), none while it is empty or unreadable. */
export function inboxRows(json) {
  if (json === "" || json === undefined || json === null) return [];
  try {
    const rows = JSON.parse(json);
    return Array.isArray(rows) ? rows : [];
  } catch (error) {
    return [];
  }
}

/** The bell's name for a screen reader: "Inbox", or "Inbox: 3". */
export function bellName(count) {
  return count === 0 ? "Inbox" : `Inbox: ${count}`;
}
