// The steps that make one list of rows into the next (`KeyedRows.qml`), each row known by its key.

/** `items` as rows: `[{ key, json }]`, the item as JSON; `keyOf` names an item, and one named twice gets a number. */
export function named(items, keyOf) {
  const seen = new Map();
  return items.map((item, index) => {
    const name = String(keyOf(item, index));
    const times = seen.get(name) ?? 0;
    seen.set(name, times + 1);
    return { key: times === 0 ? name : `${name} ${times + 1}`, json: JSON.stringify(item) };
  });
}

/** `next` up to where it has more than `most` rows that are not in `held`; whole as far as it has rows that are. */
export function part(held, next, most) {
  const known = new Set(held.map((row) => row.key));
  let fresh = 0;
  let end = next.length;
  for (let at = 0; at < next.length; at += 1) {
    if (known.has(next[at].key)) end = next.length;
    else if (++fresh > most && end === next.length) end = at;
  }
  return end === next.length ? next : next.slice(0, end);
}

/**
 * What to do, in order, to make the rows `held` into `next`: `remove` and `insert` one `at` its place, `move` one `from` a
 * place `to` another, `set` what one says. A row whose key stays is never made again.
 */
export function steps(held, next) {
  const out = [];
  const rows = held.slice();
  const placeOf = new Map(next.map((row, at) => [row.key, at]));
  for (let at = rows.length - 1; at >= 0; at -= 1) {
    if (placeOf.has(rows[at].key)) continue;
    rows.splice(at, 1);
    out.push({ kind: "remove", at });
  }
  const move = (from, to) => {
    rows.splice(to, 0, rows.splice(from, 1)[0]);
    out.push({ kind: "move", from, to });
  };
  const known = new Set(rows.map((row) => row.key));
  next.forEach((row, at) => {
    if (!known.has(row.key)) {
      rows.splice(at, 0, row);
      out.push({ kind: "insert", at, row });
      return;
    }
    const from = rows.findIndex((one, index) => index >= at && one.key === row.key);
    // The one that stood here goes further down: that one moves, not every one after it.
    if (from === at + 1) move(at, Math.min(placeOf.get(rows[at].key), rows.length - 1));
    else if (from !== at) move(from, at);
    if (rows[at].json !== row.json) {
      rows[at] = row;
      out.push({ kind: "set", at, json: row.json });
    }
  });
  return out;
}
