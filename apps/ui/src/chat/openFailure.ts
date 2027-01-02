import { AppFailure, asSentence } from "@omp-app/contracts";

/**
 * Why a chat could not open, in words a person can act on. A new chat whose omp stopped as it started carries the
 * server's typed reason (`startup`): "Try again" would fail the same way, so the words say what is missing and where to
 * fix it. A chat with no model at all opens (the chat host's `no-model.ts`), so `no_model` is a model that was asked
 * for and is missing; both it and `no_credentials` are fixed in Settings → Providers. A chat the server no longer has
 * says so. Any other failure is said in its own words.
 */
export function openFailureText(failure: unknown): string {
  if (failure instanceof AppFailure) {
    switch (failure.appError.startup) {
      case "no_model":
        return "Could not open this chat. Its model is not set up. Sign in to a provider under Settings → Providers → Sign-in, select a model in the message box, then start a new chat.";
      case "no_credentials":
        return "Could not open this chat: its model's sign-in does not work any more. Sign in again under Settings → Providers → Sign-in, then start a new chat.";
      case "other":
        return "Could not open this chat: its program stopped as it started. Open a terminal and run “omp-app tui” to see why, then start a new chat.";
      case undefined:
        break;
    }
    if (failure.appError.code === "not_found")
      return "Could not open this chat. It is no longer available on the server.";
  }
  return `Could not open this chat. ${asSentence(failure instanceof Error ? failure.message : String(failure))}`;
}

/** What the person can do about a chat that could not open: open it again, or start a new chat. */
export type OpenFailureAction = "reopen" | "new-chat";

/**
 * A chat the server no longer has, or whose omp stopped as it started, gets New chat: opening it again would fail the
 * same way. Any other failure gets Try again.
 */
export function openFailureAction(failure: unknown): OpenFailureAction {
  if (
    failure instanceof AppFailure &&
    (failure.appError.startup !== undefined || failure.appError.code === "not_found")
  )
    return "new-chat";
  return "reopen";
}

/**
 * The open failed because the link to the app's server dropped or timed out (the client's own failure for its calls):
 * the chat is opened again by itself once the link is back.
 */
export function lostWithTheLink(failure: unknown): boolean {
  return (
    failure instanceof AppFailure &&
    failure.appError.code === "unavailable" &&
    failure.appError.retryable
  );
}

/** The app's server has no open chat by that id: it restarted, and the chat's omp ended with the old server. */
export function notOpenOnServer(failure: unknown): boolean {
  return failure instanceof AppFailure && failure.appError.code === "not_found";
}

/**
 * The server says the chat is not there at all: no running chat and no session file under its id. Only then may a page
 * that was asked to open the chat by its id start a new one in its place; any other `not_found` (omp stopped as it opened a
 * chat that exists) says what happened and offers Try again and New chat.
 */
export function chatIsGone(failure: unknown): boolean {
  return (
    failure instanceof AppFailure &&
    failure.appError.code === "not_found" &&
    failure.appError.notFoundReason === "chat_gone"
  );
}
