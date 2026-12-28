// The room under a chat's last row, as the web app's list keeps it (`apps/ui/src/chat/endRoom.ts`, which says why): what the
// end loses stays as room for the next rows, so the lines above only go up for a reader who follows it, and stay for one a
// little above. Held to it by `tools/endroom.test.ts`. ES2016, as Qt's engine reads it.

/** One list's room; each function as the web's `EndRoom` has it. */
export function endRoom() {
  let room = 0;
  let most = 0;
  let seen = [];
  return {
    /** The room for a layout that ends at `end` without it; `startOf(key)`: where a row starts, undefined for one that is gone. */
    roomFor(end, startOf) {
      if (seen.length === 0) return room;
      for (const row of seen) {
        const start = startOf(row.key);
        if (start !== undefined) return Math.min(most, Math.max(0, row.toBottom - (end - start)));
      }
      return 0;
    },
    /** The list shows `view` pixels from `top` on, its `rows` (`{ key, start }`) ending at `end` with `room` under them. */
    drawn(at) {
      most = Math.round(at.view / 2);
      const foot = Math.min(at.top + at.view, at.end + at.room);
      room = Math.max(0, Math.round(foot - at.end));
      seen = [];
      if (at.end - foot > most) return;
      const inView = at.rows.filter((row) => row.start >= at.top && row.start < at.top + at.view);
      const across = at.rows.filter((row) => row.start < at.top).slice(-1);
      seen = [...inView, ...across].map((row) => ({
        key: row.key,
        place: row.start - at.top,
        toBottom: Math.round(foot - row.start),
      }));
    },
    /** Where the view begins for its rows to stand where they stood at the last draw; undefined with none of them left. */
    topFor(startOf) {
      for (const row of seen) {
        const start = startOf(row.key);
        if (start !== undefined) return start - row.place;
      }
      return undefined;
    },
    /** The rows stand anew: nothing of the last draw holds. */
    clear() {
      room = 0;
      seen = [];
    },
    /** The view got `px` taller as new rows came in: room for them. */
    take(px) {
      const taken = Math.min(px, most - room);
      if (taken <= 0) return;
      room += taken;
      seen = seen.map((row) => ({
        key: row.key,
        place: row.place,
        toBottom: row.toBottom + taken,
      }));
    },
    /** The view got `px` shorter: off the room, as far as it goes; whether there was any. */
    give(px) {
      const given = Math.min(px, room);
      if (given <= 0) return false;
      room -= given;
      seen = seen.map((row) => ({
        key: row.key,
        place: row.place,
        toBottom: row.toBottom - given,
      }));
      return true;
    },
  };
}
