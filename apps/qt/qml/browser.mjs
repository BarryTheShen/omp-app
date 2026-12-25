export function browserName(reported) {
  if (reported === null) return "your browser";
  const named = /^(Edg|Chrome)\/(\d+)/.exec(reported);
  if (named === null) return reported;
  return (named[1] === "Edg" ? "Edge " : "Chrome ") + named[2];
}

export function modifiersOf(event) {
  return (
    (event.altKey ? 1 : 0) |
    (event.ctrlKey ? 2 : 0) |
    (event.metaKey ? 4 : 0) |
    (event.shiftKey ? 8 : 0)
  );
}

export function coordinatesOf(x, y, rect, frame) {
  if (rect === null || !frame || rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 };
  return {
    x: ((x - rect.x) / rect.width) * frame.width,
    y: ((y - rect.y) / rect.height) * frame.height,
  };
}

export function keyInput(event, type) {
  if (event.isComposing || ["Shift", "Control", "Alt", "Meta"].includes(event.key)) return null;
  const pastes =
    ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "v") ||
    (event.shiftKey && event.key === "Insert");
  if (pastes) return null;
  const types = event.key.length === 1 && !event.ctrlKey && !event.metaKey;
  const input = {
    kind: "key",
    type: type,
    key: event.key.slice(0, 40),
    code: event.code.slice(0, 40),
    keyCode: Math.min(255, Math.max(0, event.keyCode)),
    modifiers: modifiersOf(event),
  };
  if (type === "keyDown" && event.key === "Enter") input.text = "\r";
  else if (type === "keyDown" && types) input.text = event.key;
  return input;
}

/** How many movements may wait for their answer, and the furthest the server takes for one step of the wheel. */
const MOVEMENTS_UNDER_WAY = 4;
const inBounds = (delta) => Math.max(-100000, Math.min(100000, delta));
const isMovement = (input) => input.kind === "wheel" || (input.kind === "mouse" && input.type === "mouseMoved");

/** `next` in place of `before`, when both say one thing: where the pointer is, or how far the wheel went. */
function asOne(before, next) {
  if (before.kind !== next.kind || before.modifiers !== next.modifiers) return null;
  if (next.kind === "wheel")
    return Object.assign({}, next, {
      deltaX: inBounds(before.deltaX + next.deltaX),
      deltaY: inBounds(before.deltaY + next.deltaY),
    });
  return before.button === next.button ? next : null;
}

/**
 * What the pointer and the keys do in the live page, on its way to the server (the web's `InputLine`): on a slow line
 * only the pointer's newest place waits and the wheel's steps add up; presses, keys and text go at once, in order, after
 * the movement that still waits. `send(input, done)` calls `done` once the server has it, also when it failed.
 */
export function inputLine(send) {
  let underWay = 0;
  const waiting = [];
  const go = (movement) => {
    underWay += 1;
    send(movement, () => {
      underWay -= 1;
      next();
    });
  };
  const next = () => {
    while (underWay < MOVEMENTS_UNDER_WAY && waiting.length > 0) go(waiting.shift());
  };
  return {
    add: (input) => {
      if (!isMovement(input)) {
        for (const movement of waiting.splice(0)) go(movement);
        send(input, () => {});
        return;
      }
      const one = waiting.length === 0 ? null : asOne(waiting[waiting.length - 1], input);
      if (one === null) waiting.push(input);
      else waiting[waiting.length - 1] = one;
      next();
    },
  };
}
