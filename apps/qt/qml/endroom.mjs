// The room under a chat's last row, as the web app's list keeps it (`apps/ui/src/chat/endRoom.ts`, which says why): what the
// end loses while its reader follows it stays as room for the next rows, so the lines above only go up. Held to it by
// `tools/endroom.test.ts`. ES2016, as Qt's engine reads it.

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
      if (!at.follows) {
        seen = [];
        room = Math.min(at.room, Math.max(0, Math.round(at.top + at.view - at.end)));
        return;
      }
      room = at.room;
      const bottom = Math.min(at.top + at.view, at.end + at.room);
      const inView = at.rows.filter((row) => row.start >= at.top && row.start < at.top + at.view);
      const across = at.rows.filter((row) => row.start < at.top).slice(-1);
      seen = [...inView, ...across].map((row) => ({
        key: row.key,
        toBottom: Math.round(bottom - row.start),
      }));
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
      seen = seen.map((row) => ({ key: row.key, toBottom: row.toBottom + taken }));
    },
    /** The view got `px` shorter: off the room, as far as it goes; whether there was any. */
    give(px) {
      const given = Math.min(px, room);
      if (given <= 0) return false;
      room -= given;
      seen = seen.map((row) => ({ key: row.key, toBottom: row.toBottom - given }));
      return true;
    },
  };
}
