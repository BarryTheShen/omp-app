export const BANNER_AFTER_MS = 2000;
export const BANNER_AFTER_RETURN_MS = 6000;

export const REFUSED_WORDS = Object.freeze({
  expired:
    "This link has expired. Open the app with the link omp-app printed when it last started.",
  invalid: "This link is not valid. Open the app with the link omp-app printed.",
  unpaired: "This device is not paired with the app. Reload the page to pair it.",
  origin: "The app does not accept connections from this page's address.",
});

const CLOSED_WORDS = "The connection to the app has closed.";
const REFUSAL_KINDS = ["expired", "invalid", "unpaired", "origin"];

/** The desktop banner's words and actions, matching ConnectionBanner.tsx without its page-update message. */
export function connectionBanner(state, downForMs, sinceReturnMs) {
  if (state === null || state === undefined) return null;
  if (
    state.state === "open" ||
    state.state === "connected" ||
    state.state === "connecting" ||
    state.state === "starting" ||
    state.state === "unpaired" ||
    state.state === "pairing" ||
    state.state === "offline"
  )
    return null;
  if (state.state === "reconnecting") {
    if (
      downForMs < BANNER_AFTER_MS ||
      (sinceReturnMs !== null && sinceReturnMs < BANNER_AFTER_RETURN_MS)
    )
      return null;
    return {
      kind: "reconnecting",
      words: "Reconnecting to the app…",
      buttons: ["Reconnect now", "Change server"],
    };
  }
  if (typeof state.refusal === "string" && REFUSAL_KINDS.indexOf(state.refusal) !== -1) {
    return { kind: "refused", words: REFUSED_WORDS[state.refusal], buttons: [] };
  }
  return { kind: "closed", words: CLOSED_WORDS, buttons: ["Reload", "Change server"] };
}
