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
