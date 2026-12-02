import { FramedBy } from "@omp-app/contracts";
import { embed } from "../lite/embed";
import { panelInside } from "./panelWords";

/**
 * What a pairing page tells the app of the frame it runs in: nothing when it is a page of its own; `framed` whenever it
 * runs in a frame (the browser says so, whatever the app around it does), and `framedBy` when it knows that app's origin.
 * Whoever allows the request is told which app the panel is inside, and that the panel will hold the device's key.
 */
export interface PageFrame {
  readonly framed?: true;
  readonly framedBy?: string;
}

/** The first of these that is an origin the app can name (`FramedBy`), else null. */
export function framedByOf(...origins: readonly (string | null | undefined)[]): string | null {
  for (const origin of origins) {
    if (typeof origin === "string" && FramedBy.safeParse(origin).success) return origin;
  }
  return null;
}

/**
 * This page's frame, for the pairing routes. The origin is the one the host's first `hello` came from (the browser's
 * word, which the host cannot change), else the browser's list of ancestors where it keeps one (Firefox does not).
 * A framed page that knows neither waits for the host's `hello` (3 s at most) before it says it is framed without an
 * origin: a host that never says who it is is still shown as a panel.
 */
export async function frameOfThisPage(): Promise<PageFrame> {
  if (window.parent === window) return {};
  const known = (): string | null =>
    framedByOf(embed?.getSnapshot().origin, window.location.ancestorOrigins?.[0]);
  if (known() === null) await embed?.helloSettled();
  const framedBy = known();
  return framedBy === null ? { framed: true } : { framed: true, framedBy };
}

/**
 * What a pairing page in a frame tells the person on it before they ask or type a code: the app it is inside, and that
 * pairing gives that app the device's key. Null for a page of its own.
 */
export function pairingInsideNotice(framed: boolean, origin: string | null): string | null {
  if (!framed) return null;
  const framedBy = framedByOf(origin, window.location.ancestorOrigins?.[0]);
  const inside = panelInside(framedBy === null ? { framed: true } : { framed: true, framedBy });
  return `This page is a panel inside ${inside}: pairing gives that app this device's key.`;
}
