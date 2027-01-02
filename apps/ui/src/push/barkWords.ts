/** What Settings says of notifications through Bark, shared by the web app and the iPhone app. No DOM. */

import type { BarkSettings } from "@omp-app/contracts";
import { brand } from "@omp-app/contracts/brand";

export const BARK_INTRO = `For an iPhone app signed with a free Apple ID, which cannot receive its own notifications. Every notification is also sent to Bark, an iPhone app for push messages from a server. Selecting one opens the chat in ${brand.name}. The Bark app shows its server and device key.`;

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
