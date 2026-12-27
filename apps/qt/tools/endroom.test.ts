// The room under a chat's last row (`qml/endroom.mjs`) against the web app's (`apps/ui/src/chat/endRoom.ts`): the same for
// the same draws, over long runs of rows that come, go, grow and shrink.
import { expect, test } from "bun:test";
import { EndRoom } from "../../ui/src/chat/endRoom";
import { endRoom } from "../qml/endroom.mjs";

/** The same numbers each time. */
function numbers(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state % below;
  };
}

test("the room is the web's, whatever the rows do", () => {
  for (let seed = 1; seed <= 40; seed += 1) {
    const next = numbers(seed);
    const [ours, webs] = [endRoom(), new EndRoom()];
    let rows = [{ key: "first", height: 900 }];
    let view = 800;
    for (let step = 0; step < 200; step += 1) {
      const kind = next(10);
      const at = Math.max(0, rows.length - 1 - next(3));
      if (kind < 4) rows = [...rows, { key: `row ${step}`, height: 20 + next(200) }];
      else if (kind < 6 && rows.length > 1) rows = rows.filter((_, index) => index !== at);
      else if (kind < 9)
        rows = rows.map((row, index) => (index === at ? { ...row, height: 20 + next(300) } : row));
      else {
        const px = next(60);
        if (next(2) === 0) {
          expect(ours.give(px)).toBe(webs.give(px));
          view -= px;
        } else {
          ours.take(px);
          webs.take(px);
          view += px;
        }
      }
      if (next(50) === 0) {
        ours.clear();
        webs.clear();
      }
      let end = 0;
      const placed = rows.map((row) => {
        const start = end;
        end += row.height;
        return { key: row.key, start };
      });
      const startOf = (key: unknown) => placed.find((row) => row.key === key)?.start;
      const room = webs.roomFor(end, startOf);
      expect(ours.roomFor(end, startOf)).toBe(room);
      // (One draw in twelve the reader has gone up.)
      const top = Math.max(0, end + room - view - (next(12) !== 0 ? 0 : next(600)));
      const drawn = { room, end, top, view, rows: placed };
      ours.drawn(drawn);
      webs.drawn(drawn);
    }
  }
});
