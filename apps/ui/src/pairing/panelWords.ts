/** Which app a pairing request or a device is a panel inside, in words; shared by the web and iPhone apps. */

/** What a request or a device says of its frame (`PairingRequest`, `PairedDevice`). */
export interface Framed {
  readonly framed?: boolean | undefined;
  readonly framedBy?: string | undefined;
  /** A request only: the name of a device that paired from the same app before, else null. */
  readonly framedBefore?: string | null | undefined;
}

/** The app an origin names, in words the person knows it by. */
function appOf(origin: string): string {
  const at = origin.indexOf("://");
  const scheme = origin.slice(0, at);
  const rest = origin.slice(at + 3);
  const start = rest.length > 8 ? `${rest.slice(0, 8)}…` : rest;
  switch (scheme) {
    case "moz-extension":
      return `a Firefox or Zen extension (moz-extension://${start})`;
    case "chrome-extension":
      return `a Chrome or Edge extension (chrome-extension://${start})`;
    case "vscode-webview":
    case "vscode-file":
      return "VS Code";
    default:
      return rest;
  }
}

/** Which app the panel is inside ("a Firefox or Zen extension (moz-extension://1a2b3c4d…)"); null when it is no panel. */
export function panelInside(from: Framed): string | null {
  if (from.framedBy !== undefined) return appOf(from.framedBy);
  return from.framed === true ? "another app that did not identify itself" : null;
}

/**
 * What the person allowing a request is told when it comes from a panel: the app it is inside, that the panel will hold
 * the device's key, and whether that app paired before. Null when the request is from a page of its own.
 */
export function panelWarning(request: Framed): string | null {
  const inside = panelInside(request);
  if (inside === null) return null;
  const held = `In a panel inside ${inside}. That app receives this device's key.`;
  if (request.framedBy === undefined || request.framedBefore === undefined) return held;
  return request.framedBefore === null
    ? `${held} This app has not paired before.`
    : `${held} The same app was paired before as ${request.framedBefore}.`;
}
