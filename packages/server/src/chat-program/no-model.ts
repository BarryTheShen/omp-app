/**
 * A chat with no model at all opens (`session-factory.ts`), as omp's own terminal does, so a new user can sign in from
 * the app: omp signs in inside a chat. Until a model is set up, a message gets this answer instead of the harness's own
 * words, which name its terminal commands. `signIn`: how to sign in to a provider for such a chat.
 */
export const noModelHint = (signIn: string): string =>
  `No model is set up yet. ${signIn}, choose a model in the message box, then send the message again.`;

/** omp's. */
export const NO_MODEL_HINT = noModelHint(
  "Sign in to a provider under Settings → Providers → Sign-in (or set an API key there)",
);
