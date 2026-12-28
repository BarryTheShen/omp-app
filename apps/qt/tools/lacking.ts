// What Qt's engine lacks of the built-ins that the web's own code calls, for the scripts made from it
// (`authority-qt.ts`, `round-qt.ts`): each is put in where it is missing.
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
