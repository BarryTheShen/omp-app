/** What Settings says of notifications through Bark, shared by the web app and the omp RN iPhone app. No DOM. */
import type { BarkSettings } from "@omp-app/contracts";

export const BARK_INTRO =
  "For an iPhone app that cannot get notifications of its own (the omp RN app, signed with a free Apple ID): every notification the app sends also goes to Bark, an iPhone app that takes pushes from a server. Tapping one opens the chat in the omp RN app. Bark's server and device key are in the Bark app.";

/** The Bark server set, in words. */
export const barkSetWords = (settings: NonNullable<BarkSettings>): string =>
  `Notifications also go to ${settings.server}${settings.encrypted ? ", encrypted end to end" : ""}.`;

/** What a test sent to every device and Bark came to. */
export const barkTestWords = (result: {
  readonly sent: number;
  readonly failed: number;
}): string =>
  result.failed === 0
    ? `Sent to ${result.sent === 1 ? "1 place" : `${result.sent} places`}: it shows in a moment.`
    : `Sent to ${result.sent}; ${result.failed} did not take it. Check Bark's server and device key.`;
