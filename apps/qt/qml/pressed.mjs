// What was pressed on a page and is on its way to the server (`session.press`), as the web's `pressed.ts` has it.

/** The presses of one `kind` in `session.presses`, in their order: `[{on, makes}]`. */
export function pressesOf(presses, kind) {
  return presses === "" ? [] : JSON.parse(presses).filter((press) => press.kind === kind);
}

/**
 * The list as the presses make it, each on what the one before left, as the server will: some of an item's `fields`, its
 * place `before` another (null: last), or `gone`. `change` makes an item with its fields.
 */
export function pressedItems(items, presses, change) {
  let shown = items;
  for (const { on, makes } of presses) {
    const item = shown.find((one) => one.id === on);
    if (item === undefined) continue;
    if (makes.fields !== undefined) {
      const next = change
        ? change(item, makes.fields)
        : Object.assign({}, item, makes.fields);
      shown = shown.map((one) => (one === item ? next : one));
      continue;
    }
    const rest = shown.filter((one) => one !== item);
    const at =
      makes.gone || makes.before === null ? -1 : rest.findIndex((one) => one.id === makes.before);
    shown = makes.gone
      ? rest
      : at === -1
        ? rest.concat([item])
        : rest.slice(0, at).concat([item], rest.slice(at));
  }
  return shown;
}

/** The other half of a double click comes this soon: what it was made on moved or turned into something else at the first. */
export const DOUBLE_MS = 350;
