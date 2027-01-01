/**
 * The options of a plan (`thread_ask` with `plan: true`), by how their words begin: those that let the chat build, and
 * the two that do not. The server adds the ones a chat left out, so a question that has all three is a plan: no field
 * of it says so, which the apps that are out would refuse.
 */
export const PLAN_OPTIONS = [
  { added: { label: "Build it" }, stands: "yes", begins: /^build it\b/i },
  {
    // The pick alone tells the chat nothing it could change.
    added: { label: "Change it", description: "Describe the changes in a note or a reply" },
    stands: "changes",
    begins: /^change it\b/i,
  },
  { added: { label: "Don't build it" }, stands: "no", begins: /^don['’]t build it\b/i },
] as const;

export const planOption = (label: string) =>
  PLAN_OPTIONS.find(({ begins }) => begins.test(label.trim()));

export const isPlan = (options: readonly { readonly label: string }[]): boolean =>
  PLAN_OPTIONS.every(({ begins }) => options.some(({ label }) => begins.test(label.trim())));
