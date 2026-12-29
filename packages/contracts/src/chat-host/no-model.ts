/**
 * A chat with no model at all, because nobody has signed in to a provider for its program yet. It opens all the same, as
 * omp's own terminal does: signing in runs inside a chat. Said the same by every program, as such a chat opens and when a
 * message is refused; the apps know the words (`noModelOf`) and put Sign in beside them.
 */

const NO_MODEL = "No model is set up yet.";

/** What a chat says that has no model; `place`: what the program's sign-in is called under Settings → Providers. */
export const noModelWords = (place: string): string =>
  `${NO_MODEL} Sign in to a provider under Settings → Providers → ${place}, then choose a model in the message box.`;

export interface NoModel {
  /** What is missing: `No model is set up yet`. */
  readonly title: string;
  /** What to do about it, where Sign in stands beside it. */
  readonly text: string;
}

/** Whether a failure or a notice says that the chat has no model; null for any other text. */
export const noModelOf = (text: string): NoModel | null =>
  text.startsWith(NO_MODEL)
    ? {
        title: NO_MODEL.slice(0, -1),
        text: "Sign in to a provider first. Its models are then in the message box.",
      }
    : null;
