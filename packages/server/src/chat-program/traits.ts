/**
 * What is true of some harnesses only, and decides what the app gives and tells their chats: each program says what holds
 * for its own. What is left out does not hold.
 */
export interface HarnessTraits {
  /** Its tools open a file sent to the chat by the address a message names it by (`local://<name>`); else by its path. */
  readonly opensLocal?: true;
  /** It has a to-do list of its own, for the steps of a chat's work. */
  readonly ownTodos?: true;
  /** Its program summarises a persistent agent in a quiet hour (`summarise_when_quiet`). */
  readonly quietSummary?: true;
}
