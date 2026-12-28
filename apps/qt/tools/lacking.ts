// What Qt's engine lacks of the built-ins that the web's own code calls, for the scripts made from it
// (`authority-qt.ts`, `round-qt.ts`, `helpers-qt.ts`): each is put in where it is missing.
const added = (on: string, name: string, make: string): string => `if (!${on}.${name})
  Object.defineProperty(${on}, "${name}", {
    value: ${make},
    writable: true,
    configurable: true,
  });
`;

export const FLAT_MAP = added(
  "Array.prototype",
  "flatMap",
  "function (make) { return [].concat(...this.map(make)); }",
);
export const FROM_ENTRIES = added(
  "Object",
  "fromEntries",
  "function (pairs) { const made = {}; for (const [name, value] of pairs) made[name] = value; return made; }",
);
export const AT = added(
  "Array.prototype",
  "at",
  "function (at) { return this[at < 0 ? this.length + at : at]; }",
);

/**
 * Ids in the order `localeCompare` gives them with `numeric` ("Reader2" before "Reader10"), which Qt's engine reads past:
 * runs of digits by their size, letters without case first.
 */
export function byNumbers(a: string, b: string): number {
  const [left, right] = [a, b].map((id) => id.toLowerCase().match(/[0-9]+|[^0-9]+/g) || []);
  for (let at = 0; at < Math.min(left.length, right.length); at += 1) {
    if (left[at] === right[at]) continue;
    const size = Number(left[at]) - Number(right[at]);
    if (size) return size;
    return left[at] < right[at] ? -1 : 1;
  }
  return left.length - right.length;
}
