/** What Settings says of notifications through Bark, shared by the web app and the iPhone app. No DOM. */

import type { BarkSettings } from "@omp-app/contracts";
import { brand } from "@omp-app/contracts/brand";

export const BARK_INTRO = `For ${brand.name} on an iPhone when it is signed with a free Apple ID, which gives it no notifications of its own: every notification also goes to Bark, an iPhone app that takes pushes from a server. Tapping one opens the chat in ${brand.name}. Bark's server and device key are in the Bark app.`;

/** The Bark server set, in words. */
export const barkSetWords = (settings: NonNullable<BarkSettings>): string =>
  `Notifications are also sent to ${settings.server}${settings.encrypted ? ", encrypted end to end" : ""}.`;

/** What a test sent to every device and Bark came to. */
export const barkTestWords = (result: {
  readonly sent: number;
  readonly failed: number;
}): string =>
  result.failed === 0
    ? `Sent to ${result.sent === 1 ? "1 place" : `${result.sent} places`}. The notification appears in a moment.`
    : `Sent to ${result.sent}. ${result.failed} failed. Check Bark's server and device key.`;
